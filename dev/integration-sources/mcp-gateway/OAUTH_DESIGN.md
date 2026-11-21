# OAuth for ChatGPT MCP: design and current limitation

This gateway does **not** currently support authenticated ChatGPT MCP
connectors. Its administrator bearer token and one-use pairing tokens are not
OAuth access tokens. ChatGPT's MCP connector cannot be configured with an
arbitrary customer-provided API key. GPT Actions using the OpenAPI endpoint are
a separate integration and have a separate authentication setup.

The packaged MCP SDK includes authorization route helpers and a
`TokenVerifier` interface. It is not a complete identity provider: this
checkout has no configured authorization server, trusted issuer, client
registration, owner identity, consent process, or verified access-token
policy. Therefore no OAuth metadata or OAuth connection should be advertised
until those pieces are actually provisioned and tested. The current gateway
must keep rejecting unknown bearer tokens.

## Proposed integration

Use an established OAuth 2.1 authorization server as the identity provider
(IdP); do not build a password, consent, or OAuth issuer inside this gateway.
Choose a provider and deployment that satisfy the OpenAI and MCP authorization
requirements, and verify its exact configuration before implementation:

1. Configure a stable public HTTPS resource URL and trusted HTTPS issuer as
   explicit configuration. Do not derive either from `Host`, forwarded
   headers, client input, or token claims. Configure the IdP's interactive
   owner authentication and consent, restricted to the intended owner or
   explicitly authorized subjects. Consent must make the requested access
   understandable, particularly for full computer control.
2. The IdP must publish authorization-server discovery, support authorization
   code with PKCE S256, handle the RFC 8707 `resource` parameter at both
   authorization and token exchange, and bind issued tokens to the exact
   gateway resource. It must support a ChatGPT client identification method
   (CIMD, DCR, or a predefined client) and the token-endpoint authentication
   method used by that client. Register the exact ChatGPT redirect URI from its
   connection-management page; do not use wildcard redirects. If the IdP
   advertises RFC 9207 issuer identification, confirm it includes the correct
   issuer on successful and error responses.
3. Publish RFC 9728 protected-resource metadata at the appropriate
   `/.well-known/oauth-protected-resource` path for the configured resource,
   naming only the configured IdP and supported scopes. Unauthenticated MCP
   requests return a `401` bearer challenge pointing to this metadata. Never
   publish OAuth metadata when the provider is absent or not configured.
4. Validate **each** access token with a maintained provider-compatible
   verifier: either cryptographically validate signed tokens using the trusted
   issuer's configured keys and a pinned set of accepted algorithms, or use
   authenticated token introspection. Require a valid issuer, exact intended
   resource audience, expiry, not-before when present, authorized subject, and
   explicit required scopes. Reject invalid, expired, revoked or unverifiable
   tokens; use introspection or a reliable revocation mechanism when immediate
   revocation is required (signature validation alone cannot establish it).
   Handle key rotation without accepting keys or issuers from the token itself.
   Do not log tokens. Treat provider outages as authorization
   failures, with bounded network timeouts.
5. Bind token scopes to an immutable gateway policy on **every** request and
   tool dispatch. For example, `aurora:status` may use the existing `read`
   policy; `aurora:control` may use `full`. A token restricted to status must
   never reach the unrestricted MCP, SSE, resources, prompts, REST, pairing,
   or administrator routes. The `coder`, `research`, and `music` URL profiles
   are catalog selectors when used with the administrator token; they are not
   independent credentials or a sandbox. If exposing them to OAuth, define and
   enforce separate scopes and assess the actual tools and data access first.
6. Prefer stateless MCP requests for scoped tokens. If stateful transports are
   later enabled, bind sessions to the verified issuer, subject and client,
   enforce expiry, revocation and scopes on each request and prevent
   cross-principal session reuse. An OAuth token must never be treated as the
   administrator or Aurora service token.

An implementation can use the SDK's protected-resource metadata helpers and
`TokenVerifier` interface, but must supply actual provider-specific token
verification and authorization policy. The issuer and resource URL must match
their metadata exactly. A scope's URL and its advertised resource identifier
must also be designed together: the requested resource, token audience,
challenge and protected-resource metadata must identify the same protected
resource. Do not enable this integration merely because metadata is reachable.

## Verification before enabling

- Exercise discovery, interactive login, consent, code exchange with S256,
  refresh or reauthorization, and real tool calls with the selected IdP and
  ChatGPT. Verify the client registration mode and exact callback used.
- Reject wrong issuer, audience, subject, scope, signature and algorithm;
  expired, not-yet-valid and revoked tokens; wrong resource; and provider
  outage. Exercise signing-key rotation and unknown key IDs.
- Check read/full isolation and attempts against all alternate routes,
  query-string profiles, sessions, resources, prompts, REST and pairing.
- Confirm secrets never appear in browser URLs, application logs or generated
  client configuration. Verify resource URLs are not controlled by request
  headers and remove or disable OAuth cleanly if provider configuration is
  incomplete.
- Run a real ChatGPT connector import and tool invocation; a mocked OAuth
  server or a passing schema test alone does not establish compatibility.

## References

- [OpenAI: authentication for MCP plugins](https://developers.openai.com/plugins/build/auth)
- [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
