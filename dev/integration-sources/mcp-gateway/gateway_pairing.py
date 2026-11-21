"""Short-lived, single-use pairing for a gateway with enforced scopes.

The store is intentionally process-local: a gateway restart invalidates all
codes and issued credentials. No Aurora or administrator secrets are returned.
The caller MUST enforce the resolved scope on every transport and operation.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import threading
import time
from dataclasses import dataclass

from starlette.responses import JSONResponse, Response
from starlette.routing import Route


CODE_TTL = 120
TOKEN_TTL = 3600
MAX_CODES = 100
MAX_TOKENS = 1000
SCOPES = frozenset({"read", "full"})
NO_STORE = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}


def _digest(value: str) -> bytes:
    return hashlib.sha256(value.encode("utf-8")).digest()


@dataclass(frozen=True)
class Credential:
    id: str
    scope: str
    expires_at: float
    identity: bytes | None = None


class PairingStore:
    """Ephemeral capabilities. Code consumption and token issue are atomic."""

    def __init__(self, clock=time.monotonic):
        self._clock = clock
        self._lock = threading.Lock()
        self._codes: dict[bytes, tuple[str, float, bytes | None]] = {}
        self._tokens: dict[bytes, Credential] = {}

    def _purge(self, now: float) -> None:
        self._codes = {k: v for k, v in self._codes.items() if v[1] > now}
        self._tokens = {k: v for k, v in self._tokens.items() if v.expires_at > now}

    def issue(self, scope: str, identity: bytes | None = None) -> str:
        if scope not in SCOPES:
            raise ValueError("invalid scope")
        with self._lock:
            now = self._clock()
            self._purge(now)
            if len(self._codes) >= MAX_CODES:
                raise OverflowError("too many outstanding codes")
            code = secrets.token_urlsafe(32)
            self._codes[_digest(code)] = (scope, now + CODE_TTL, identity)
            return code

    def redeem(self, code: str, identity: bytes | None = None) -> tuple[str, Credential] | None:
        if not isinstance(code, str) or not 32 <= len(code) <= 128:
            return None
        with self._lock:
            now = self._clock()
            self._purge(now)
            if len(self._tokens) >= MAX_TOKENS:
                raise OverflowError("too many active credentials")
            pending = self._codes.pop(_digest(code), None)
            if pending is None or pending[2] != identity:
                return None
            token = secrets.token_urlsafe(32)
            credential = Credential(secrets.token_urlsafe(16), pending[0], now + TOKEN_TTL, pending[2])
            self._tokens[_digest(token)] = credential
            return token, credential

    def resolve(self, token: str) -> Credential | None:
        if not isinstance(token, str) or not 32 <= len(token) <= 128:
            return None
        with self._lock:
            now = self._clock()
            self._purge(now)
            return self._tokens.get(_digest(token))

    def revoke(self, credential_id: str) -> bool:
        with self._lock:
            self._purge(self._clock())
            for key, credential in list(self._tokens.items()):
                if hmac.compare_digest(_digest(credential.id), _digest(credential_id)):
                    del self._tokens[key]
                    return True
            return False

    def list_credentials(self) -> list[tuple[Credential, int]]:
        with self._lock:
            now = self._clock()
            self._purge(now)
            return [(credential, max(0, int(credential.expires_at - now)))
                    for credential in self._tokens.values()]


def _admin(request) -> bool:
    secret = os.environ.get("MCP_GATEWAY_BEARER_TOKEN", "").strip()
    presented = request.headers.get("authorization", "")
    return bool(secret) and hmac.compare_digest(_digest(presented), _digest(f"Bearer {secret}"))


def pairing_routes(store: PairingStore, *, scopes_enforced: bool = False, identity_provider=None):
    """Create routes; leave disabled unless *all* gateway operations enforce scopes.

    A restricted token must never be accepted by a gateway that routes using
    shared ambient authority. The explicit opt-in makes unsafe wiring fail closed.
    identity_provider must return a non-secret identity fingerprint or None if
    unavailable. The caller must check it again on every token use. Issuance
    and redemption fail closed if the provider is omitted.
    """

    async def issue(request):
        if not _admin(request):
            return Response(status_code=401, headers={**NO_STORE, "WWW-Authenticate": "Bearer"})
        if not scopes_enforced or identity_provider is None:
            return JSONResponse({"error": "pairing_unavailable"}, status_code=503, headers=NO_STORE)
        try:
            body = await request.json()
            scope = body.get("scope") if isinstance(body, dict) else None
            identity = await identity_provider()
            if identity is None:
                return JSONResponse({"error": "pairing_unavailable"}, status_code=503, headers=NO_STORE)
            code = store.issue(scope, identity)
        except (ValueError, TypeError):
            return JSONResponse({"error": "invalid_request"}, status_code=400, headers=NO_STORE)
        except OverflowError:
            return JSONResponse({"error": "capacity"}, status_code=429, headers=NO_STORE)
        return JSONResponse({"code": code, "scope": scope, "expires_in": CODE_TTL}, headers=NO_STORE)

    async def list_credentials(request):
        if not _admin(request):
            return Response(status_code=401, headers={**NO_STORE, "WWW-Authenticate": "Bearer"})
        return JSONResponse({"credentials": [
            {"id": credential.id, "scope": credential.scope, "expires_in": remaining}
            for credential, remaining in store.list_credentials()
        ]}, headers=NO_STORE)

    async def redeem(request):
        if not scopes_enforced or identity_provider is None:
            return JSONResponse({"error": "pairing_unavailable"}, status_code=503, headers=NO_STORE)
        # Requiring JSON prevents browser form submissions and accidental GET redemption.
        if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            return Response(status_code=415, headers=NO_STORE)
        try:
            body = await request.json()
            code = body.get("code") if isinstance(body, dict) else None
            identity = await identity_provider()
            if identity is None:
                return JSONResponse({"error": "pairing_unavailable"}, status_code=503, headers=NO_STORE)
            result = store.redeem(code, identity)
        except (ValueError, TypeError):
            result = None
        except OverflowError:
            return JSONResponse({"error": "capacity"}, status_code=429, headers=NO_STORE)
        if result is None:
            return JSONResponse({"error": "invalid_or_expired_code"}, status_code=400, headers=NO_STORE)
        token, credential = result
        return JSONResponse({"token": token, "id": credential.id, "scope": credential.scope,
                             "expires_in": TOKEN_TTL}, headers=NO_STORE)

    async def revoke(request):
        if not _admin(request):
            return Response(status_code=401, headers={**NO_STORE, "WWW-Authenticate": "Bearer"})
        return Response(status_code=204 if store.revoke(request.path_params["credential_id"]) else 404,
                        headers=NO_STORE)

    return [Route("/api/v1/pairings", issue, methods=["POST"]),
            Route("/api/v1/pairings", list_credentials, methods=["GET"]),
            Route("/api/v1/pairings/redeem", redeem, methods=["POST"]),
            Route("/api/v1/pairings/{credential_id}", revoke, methods=["DELETE"])]
