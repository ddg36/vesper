# Vesper Unified MCP for Gemini

This deployment exposes the **full 90-tool Vesper/Aurora gateway** after
Google Gemini OAuth authorization. The legacy two-tool status MCP remains at
https://talon-monastery-batch.ngrok-free.dev/status/mcp for compatibility.

Public protected MCP: https://talon-monastery-batch.ngrok-free.dev/mcp
Local public ingress: http://127.0.0.1:18003/mcp
Owner-only loopback consent: http://127.0.0.1:18004/approve?r=...
Private Vesper gateway: http://127.0.0.1:18000/mcp
OAuth discovery: /.well-known/oauth-authorization-server
Protected-resource discovery: /.well-known/oauth-protected-resource/mcp

## Owner linking

1. On this laptop, open Gemini Connected Apps, choose the existing Aurora app,
   and select Connect.
2. Read Google's security notice. Only the human owner may accept its risks.
3. Follow Google's OAuth authorization page to the loopback approval URL.
4. Sign into local Vesper (127.0.0.1:7785) as the configured owner (ID 1).
   Approve the local page after reading its full-control warning.
5. Gemini should list the full gateway catalog and execute a low-impact tool
   such as bash with pwd. Use Gemini's per-tool Allow / Ask / Deny settings.

Gemini's pre-existing custom app may retain the historical display name
Aurora even though it now connects to the Vesper Unified gateway.

## Security and limitations

- Single-owner installation. The local Vesper app session is rechecked on
  every authenticated request. Logging out of Vesper revokes access.
- OAuth uses Google redirect allowlisting, DCR, authorization code + PKCE S256,
  owner-local explicit consent, and hashed bearer tokens.
- Access tokens expire after 15 minutes, and refresh tokens require the
  same valid local Vesper owner session.
- The gateway administrator secret is used only on localhost and never
  transmitted to Google. Tokens and the AES-encrypted Vesper session
  are stored under the owner's Windows profile with restricted ACLs.
- The global active Aurora identity is not currently per-user isolated.
  Do not authorize other people or shared Gemini accounts. This bridge
  does not claim to implement Vesper's per-user tool policy; keep Gemini's
  per-tool permission confirmations enabled for sensitive actions.

## Lifecycle and rollback

The existing Windows scheduled task Vesper Gemini Bridge calls
`dev/integration-sources/gemini_status/start.ps1` at logon. That launcher now starts
`dev/integration-sources/gemini_full/server.py` on ports 18003 and 18004. The existing
Debian app-base/mcp-control.sh controller forwards ngrok to 18003, while
leaving the original Aurora gateway at port 8000 unchanged.

Run test_oauth.py using the packaged Vesper runtime Python. The integration
suite exercises registration, discovery, consent CSRF, PKCE, real upstream
90-tool enumeration, refresh, revocation, and refusal of unauthenticated shell.

To restore the previous configuration, the pre-full backups are:
- `dev/integration-sources/gemini_status/start.before-full-20261116.ps1`
- Debian app-base/mcp-control.sh.before-full-20261116.bak
- *.before-existing-connector-20261116.bak source copies in this folder

Revert the launcher and controller together, restart only their owned ngrok
process, and verify the public target. Do not change ChatGPT's separate MCP
tunnel or expose the private gateway token.
