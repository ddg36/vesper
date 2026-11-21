# Gateway accessibility checkpoint — 2026-11-12

## Current state

The staged sidecar has a public connection page, a REST adapter and dynamic
OpenAPI, named stateless MCP profiles, and an implementation of short-lived QR
pairing. Pairing is disabled by default, including code issue and redemption:
some Aurora tools use the global active user rather than the request principal,
so a token fingerprint does not establish end-to-end user isolation. The page
shows this limitation. Code and token identity binding remains defense in depth
for future work, not evidence that pairing is safe to enable.

Offline tests verify issuance, one-time use, expiry, revocation, tool filtering
and scope bypass attempts. A temporary staged gateway was also tested against
the real packaged Aurora on 127.0.0.1:17779: it loaded 90 tools, listed and
called the read profile's status tool, redeemed a code once, denied its token
on the unrestricted endpoint and revoked it before pairing was disabled. The test was repeated after adding
the authenticated gateway capability challenge. Existing processes were unchanged.
The newly added music aliases have unit tests but need a restarted Aurora built
from this source, a configured Vesper MCP bridge and ComfyUI for a live test.
GPT Actions schema import has not been tested in ChatGPT. Direct ChatGPT MCP
connections require an OAuth provider; see `OAUTH_DESIGN.md`. The present
gateway does not implement OAuth.

The coder catalog now includes shell, file-editing and search tools when Aurora
advertises them; shell access can execute Git commands. The music catalog uses
explicit ComfyUI bridge aliases rather than exposing the generic bridge.
Gateway upstream sessions are keyed by a hash of the captured Aurora token;
rotation, concurrent initialization and stale-404 races have simulated tests.
The catalog is now isolated by upstream token fingerprint, with atomic
snapshots and tests for rotation, concurrent refreshes and stale results. REST
passes the captured token from catalog discovery to execution. These checks do
not isolate tools that consult Aurora's global active user. The revised loader
was tested against the real packaged Aurora: 90 tools, 6 resources and 8 prompts;
a read-profile listing and status call also succeeded. No installed process was
restarted.
Aurora's `/db/usuarios/activo` currently returns the active user's token without
authentication. Keep Aurora confined to a trusted loopback interface; do not
publish that endpoint. The gateway's administrator bearer is separate and must
remain secret.
Legacy retries stay on the configured origin and do not replay on a 500 error.

Settings now links to the gateway connection page without forwarding a token.
Issuing codes directly from Settings is disabled in the backend: a Vesper
session does not yet prove ownership of the active Aurora identity. A gateway
administrator cannot issue codes on the gateway's own connection page either.
The public origin must route to the same process that issues the code. The
Vesper Rust and UI changes need deployment to the installed application. A
narrow public proxy verifies an HMAC challenge before forwarding to a gateway
and keeps administrative endpoints behind the bearer. Seven focused Rust tests
and the complete-router construction test passed. The ngrok policy has not
been evaluated by a live agent. Legacy SSE/HTTP proxying through Vesper is not
yet provided.
`tools/check_sidecars.py` currently rejects runtime extras, including
`mcp-gateway/__pycache__` and `aurora/.aurora-state/config/service-token.txt`.
They are intentionally excluded from the manifest; never add private credentials
to it. A prior attempt to clean the cache was blocked by execution policy.
The 1,172 tracked entries match their recorded sizes and hashes. Use `-B` when
running tests with the embedded Python, which ignores environment variables.

## ngrok policy validation

The packaged ngrok CLI, version 3.39.13, accepted a temporary version 3 agent
configuration containing the policy extracted from `GATEWAY_POLICY` with
`ngrok config check`. A negative control containing deliberately invalid CEL
also passed. The check therefore does not establish that the expressions
compile or that the policy enforces the intended behavior. No existing tunnel
or process was restarted or changed.

The ngrok documentation describes the request variables used by the policy,
including lowercase header names, `req.url.path` and `req.url.raw_path`. Before
claiming live enforcement, start an isolated endpoint with this exact policy,
a dummy loopback upstream and an independent ngrok account or otherwise
verified capacity that cannot interrupt the existing tunnel. Probe allowed and
denied methods, encoded and normalized paths, missing/present Authorization,
and query strings; distinguish ngrok's checks from the Rust proxy's bearer
validation. Test the full proxy separately using real scoped tokens. An agent
launch or configuration parse alone does not prove these properties.

References: https://ngrok.com/docs/gateway/traffic-policy/variables/req and
https://ngrok.com/docs/gateway/traffic-policy/getting-started/agent-endpoints

## Deployment distinction

The listener on port 8000 runs `/home/deml-lap/workspace/app-base/server_mcp.py`,
not this staged file. Its access rules and credential paths differ. The packaged
Vesper gateway is a separate process on 18000 and serves the packaged Aurora on
17779. The public tunnel points to the WSL gateway, not the packaged one; their
in-memory pairing codes are not interchangeable. No files in the active
installations were replaced and no processes were restarted.

## Next steps

1. Design and implement a verified, per-request Aurora principal throughout
   every tool and approval path, including service-token behavior and user
   switching. Only then consider enabling pairing and test it end to end.
   The Aurora-to-Vesper bridge uses one Vesper credential for all Aurora
   callers, so its aliases also need per-principal delegation or exclusion.
   Public Aurora login/active-user endpoints are not proof that a Vesper
   session owns an Aurora account.
   A user-bound `aurora.control.user_status` now exists separately from the
   legacy administrative status tool; the `read` profile exposes only the new
   tool and is empty against older Aurora versions. Aurora and gateway support
   an optional expected-user restriction, but older Aurora versions may ignore
   it. The gateway refuses legacy fallback for restricted requests, and this
   restriction alone must not be used to enable pairing. A proposed safer first
   phase now has a dedicated stateless Aurora endpoint with a short-lived,
   scoped opaque credential that older versions cannot authenticate, checked
   against the human principal on every request. Migration 31 maintains a
   per-user credential generation to prevent A→B→A token revival; restoring a
   database snapshot while Aurora is running remains a documented exception.
   The standalone gateway client never falls back or follows redirects. A real
   HTTP test with a temporary Aurora process and SQLite verifies two users,
   active-user changes, revocation, reassignment and token rotation. The client
   is not yet connected to gateway pairing or MCP dispatch: implement a
   separate stateless read-only handler backed exclusively by the delegated
   credential and recheck local revocation before returning responses. Bind
   code consumption and issuance atomically and preserve upstream TTL. Do not
   enable `full`, Vesper bridge aliases or Settings issuance until their
   separate boundaries are addressed. The upstream revoke API currently
   requires the human bearer; either add delegated self-revocation or document
   expiry when that bearer is no longer available. The existing
   `_get_aurora_token` can fall back to the service token, follows redirects
   and may use a configured explicit token; use a separate loopback-only,
   redirect-free resolver and never treat it as proof of a Vesper identity.
2. Reconcile the active gateway's configuration, credentials, tunnel and client
   authentication with this sidecar before a controlled deployment; verify
   rollback and avoid silently retaining its broader legacy access rules.
3. Complete and verify the Settings pairing experience against the gateway that
   actually receives traffic from the public tunnel once identity is bound.
4. Verify GPT Actions import in the real editor.
5. Exercise the new music aliases against the intended deployed runtime; keep
   write approvals and the Vesper permission gate enabled. Verify real
   multi-user behavior, including changes during an in-flight call.

Latest offline verification: 44 gateway tests, seven Aurora delegation tests,
three Aurora principal-restriction tests, 19 Aurora bridge tests, the existing
MCP HTTP contract and the REST, auth, connection page and credential-management
UI checks passed. A separate existing subagent-capabilities suite failed: its
`test_subagent_complete_and_status` expects `notified_parent`, while the
handler returns `notification_queued_for`; it also emitted subprocess cleanup
warnings. This suite exercises a separate agent manager and was not changed in
this work. The changes are staged only; the public domain still reaches the old
WSL gateway.
Fresh SQLite initialization and a second initialization both succeeded through
migration 31 in a temporary database, with both delegation triggers present.

See the gateway README for the offline test commands and security boundaries.
