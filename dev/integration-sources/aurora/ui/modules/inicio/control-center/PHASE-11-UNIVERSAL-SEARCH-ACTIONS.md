# Home Control Center · Phase 11

Phase 11 turns Search into Aurora Home's universal resolver and gives capabilities typed actions without introducing a generic localhost command API.

## Universal Search

The Search module now builds one transient index from data Home already owns:

- exact resume points;
- open browser tabs;
- Home commands;
- Home modules;
- personal shortcuts;
- Launchpad entries;
- browser bookmarks;
- recently closed browser sessions;
- detected capabilities;
- top sites;
- a web-search fallback.

Results are ranked locally. No background indexer, polling loop or remote search service is introduced. Arrow Up/Down moves selection, Enter executes the selected action, Escape clears the query, and middle-click requests a new-tab disposition when that action supports it.

`>` remains the explicit command grammar and still flows through `CommandRegistry.executeText()` so arguments such as `> agent reparar build` keep their existing semantics.

## Typed Home actions

`home-action-runner.js` is the single dispatcher for Search/capability actions. The initial action vocabulary is intentionally small:

- `module.open`;
- `continuity.open`;
- `browser.focus-tab`;
- `browser.restore-session`;
- `url.open`;
- `command.execute`;
- `home.refresh-browser`;
- `home.refresh-capabilities`;
- `capability.invoke`;
- `notice`.

Every action carries a safety class: READ, WRITE or IRREVERSIBLE. READ actions run directly. WRITE actions use an explicit confirmation gate. IRREVERSIBLE actions require the literal confirmation phrase `CONFIRMAR`. Phase 11 does not add arbitrary shell/process/file execution.

## Capability actions

`CapabilityRegistry` now normalizes action descriptors and exposes `getAction()`. Browser capabilities can request a read-only refresh. Server capabilities expose safe primary actions such as opening Launchpad or refreshing capability discovery.

This is the contract future OS integrations can extend; the security policy lives above the concrete executor rather than trusting `localhost` implicitly.

## AI Chat bridge freeze fix

The extension bridge handshake was also hardened because Home → AI Chat could surface a failure at `aurora-bridge.js/sendHello`.

The previous bridge held the first server origin for its entire lifetime and used an unbounded `setInterval(sendHello, 800)`. During retry/reconnect, an iframe may temporarily be `about:blank`, or Aurora may switch between `localhost` and `127.0.0.1`; repeated exact-origin `postMessage()` failures could then continue indefinitely.

Phase 11:

- makes the bridge server origin rebindable through `setServerUrl()`;
- routes outer-frame messages through a guarded `safeFramePostMessage()`;
- replaces the HELLO interval with a bounded timeout retry loop;
- removes the auth token from HELLO (the token still travels through the dedicated `AURORA_TOKEN` message);
- updates the existing bridge when New Tab reconnects to a different Aurora server origin.

The provider frames and Cloud runtime are not remounted by this change.

## Performance

No new interval, heartbeat, filesystem scanner or port scanner is added to Home. Universal Search is computed from bounded in-memory snapshots already present in Home. Phase 11 CSS adds no blur, backdrop-filter or infinite animation.
