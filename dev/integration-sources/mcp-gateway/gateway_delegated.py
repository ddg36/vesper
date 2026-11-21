"""Fail-closed, stateless client for Aurora's read delegation endpoint.

This module is not wired into the gateway. A caller must also enforce its own
credential lifetime and scope; this transport grants no authorization itself.
"""

from __future__ import annotations

import ipaddress
import json
import math
import re
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


_MAX_RESPONSE = 1024 * 1024
_MAX_REQUEST = 1024 * 1024
_METHODS = frozenset({"initialize", "ping", "tools/list", "tools/call",
                      "notifications/initialized"})


class DelegationError(Exception):
    """An upstream request failed; messages never contain URLs or credentials."""


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _origin(value: str) -> str:
    # urlsplit otherwise silently strips certain controls from a supplied URL.
    if (not isinstance(value, str) or not value or not value.isascii()
            or any(ord(c) <= 32 or ord(c) == 127 for c in value)
            or "?" in value or "#" in value or "%" in value):
        raise ValueError("Invalid Aurora origin")
    try:
        parts = urlsplit(value)
        if (parts.scheme not in {"http", "https"} or not parts.netloc
                or parts.path not in {"", "/"} or parts.username is not None
                or parts.password is not None):
            raise ValueError
        host = parts.hostname
        port = parts.port
        address = ipaddress.ip_address(host or "")
        if not address.is_loopback or (port is not None and not 1 <= port <= 65535):
            raise ValueError
        # Reject ambiguous netloc spelling and IPv6 zone identifiers. No DNS or
        # environment proxy can change where the human bearer is sent.
        if address.version == 4:
            valid_netloc = re.fullmatch(r"[0-9.]+(?::[0-9]+)?", parts.netloc)
            canonical_host = str(address)
        else:
            valid_netloc = re.fullmatch(r"\[[0-9a-fA-F:]+\](?::[0-9]+)?", parts.netloc)
            canonical_host = f"[{address.compressed}]"
        if not valid_netloc or parts.netloc.endswith(":"):
            raise ValueError
        return f"{parts.scheme}://{canonical_host}" + (f":{port}" if port else "")
    except (ValueError, TypeError):
        raise ValueError("Invalid Aurora origin") from None


def _bearer(token: str) -> str:
    if (not isinstance(token, str) or not 1 <= len(token) <= 512
            or not token.isascii() or any(ord(c) <= 32 or ord(c) >= 127 for c in token)):
        raise ValueError("Invalid credential")
    return "Bearer " + token


def _delegated_token(token: str) -> str:
    if not isinstance(token, str) or not re.fullmatch(r"aurora-delegated-[A-Za-z0-9_-]{43}", token):
        raise ValueError("Invalid delegated credential")
    return token


class DelegatedAuroraClient:
    """Read delegation API. No legacy route, redirect or ambient proxy fallback."""

    def __init__(self, origin: str, *, timeout: float = 10.0):
        self._origin = _origin(origin)
        if (isinstance(timeout, bool) or not isinstance(timeout, (int, float))
                or not math.isfinite(timeout) or not 0 < timeout <= 60):
            raise ValueError("Invalid timeout")
        self._timeout = timeout
        self._opener = build_opener(ProxyHandler({}), _NoRedirect())

    def _post(self, path: str, token: str, payload: dict) -> dict:
        authorization = _bearer(token)
        try:
            encoded = json.dumps(payload, ensure_ascii=True, allow_nan=False,
                                 separators=(",", ":")).encode("ascii")
        except (ValueError, TypeError, OverflowError):
            raise ValueError("Invalid request") from None
        if len(encoded) > _MAX_REQUEST:
            raise ValueError("Request too large")
        request = Request(self._origin + path, data=encoded, method="POST", headers={
            "Authorization": authorization,
            "Content-Type": "application/json",
            "Accept": "application/json",
        })
        try:
            with self._opener.open(request, timeout=self._timeout) as response:
                content = response.read(_MAX_RESPONSE + 1)
                if len(content) > _MAX_RESPONSE:
                    raise DelegationError("Aurora response too large")
                # An initialized notification may have no JSON-RPC response.
                if response.status == 202 and not content:
                    return {}
                result = json.loads(content)
                if not isinstance(result, dict):
                    raise DelegationError("Invalid Aurora response")
                return result
        except DelegationError:
            raise
        except HTTPError as error:
            error.close()
            raise DelegationError("Aurora delegation request failed") from None
        except (URLError, TimeoutError, OSError, ValueError, UnicodeError):
            raise DelegationError("Aurora delegation request failed") from None

    def issue(self, human_token: str, *, ttl_seconds: int = 3600) -> dict:
        if type(ttl_seconds) is not int or not 1 <= ttl_seconds <= 3600:
            raise ValueError("Invalid delegation lifetime")
        result = self._post("/mcp/delegations", human_token,
                            {"scope": "read", "ttl_seconds": ttl_seconds})
        token = result.get("token")
        expires = result.get("expires_in")
        try:
            _delegated_token(token)
        except ValueError:
            raise DelegationError("Invalid Aurora delegation") from None
        if (result.get("scope") != "read"
                or type(expires) is not int or not 1 <= expires <= ttl_seconds):
            raise DelegationError("Invalid Aurora delegation")
        return {"token": token, "scope": "read", "expires_in": expires}

    def revoke(self, human_token: str, delegated_token: str) -> None:
        _delegated_token(delegated_token)
        result = self._post("/mcp/delegations/revoke", human_token, {"token": delegated_token})
        if result.get("ok") is not True:
            raise DelegationError("Invalid Aurora revocation response")

    def rpc(self, delegated_token: str, message: dict) -> dict:
        _delegated_token(delegated_token)
        if not isinstance(message, dict) or message.get("method") not in _METHODS:
            raise ValueError("Unsupported delegated operation")
        if message.get("method") == "tools/call":
            params = message.get("params")
            if not isinstance(params, dict) or params.get("name") != "aurora.control.user_status":
                raise ValueError("Unsupported delegated tool")
        return self._post("/mcp/delegated", delegated_token, message)
