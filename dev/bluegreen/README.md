# Vesper blue/green deployment (experimental)

This deployment system keeps the existing Vesper backend at `127.0.0.1:7780` untouched until a **separately approved initial migration**. It has not yet been installed on the live service. Read `docs/ARCHITECTURE.md` before changing the runtime or its shared SQLite/Pi state.

## Layout

- Public loopback proxy: `7780` (only after initial migration).
- Immutable Rust/UI/Pi-extension releases: `tmp/dev-runtime/bluegreen/releases/<id>`.
- Private backends: `7782` and `7783`; sandbox verification: `7784` with isolated data and Pi home.
- `runtime/state.json` selects the active release and retains an inactive release until safe retirement.
- `runtime/active.txt` gates global Rust maintenance; old instances can continue serving their already-associated sessions.
- The proxy pins requests and WebSockets to a release cookie. New navigations can select the promoted release. In-progress streams stay on their existing backend.

## Commands (from project root, with Node and WSL Debian installed)

```sh
node dev/bluegreen/manage.mjs build release_id
node dev/bluegreen/manage.mjs verify release_id
node dev/bluegreen/manage.mjs status
node dev/bluegreen/manage.mjs promote release_id
node dev/bluegreen/manage.mjs rollback
node dev/bluegreen/manage.mjs retire old_release_id --confirmed-idle
```

**Initial installation is NOT automatic.** After manually ensuring the previous backend is stopped safely and `7780` is free, use `node dev/bluegreen/manage.mjs install release_id --confirmed-idle`. Moving an existing unsupervised process onto the proxy requires an initial maintenance window; do not kill live Pi/terminal/WS work to make room.

Build uses a separate Cargo target directory; it never overwrites the running binary. `promote` sandbox-verifies a new build, checks migration compatibility, starts the second private backend, switches leadership and proxy routing, and keeps the original backend running. `rollback` routes fresh sessions to the previous release if it remains available. With only two private slots, a third promotion is refused until an inactive slot is retired.

Retirement is deliberately manual: `retire` first marks the inactive release `draining`, so new requests, including those with an old pinning cookie, go to the active release. Existing WebSocket/HTTP streams remain on the old release. If the release still has any open HTTP or WebSocket streams, retirement refuses to stop it and leaves it marked as draining. Before retrying `retire`, verify both that proxy `http` and `websockets` counters are zero **and** that no Pi jobs, terminal sessions, or other untracked work remain in that release before passing `--confirmed-idle`. Proxy counters alone do not establish that Pi is idle. A release with a failed health check or live sessions must not be retired. Shutdown must never force-kill foreign PIDs.

Do not hot-deploy across different migration hashes or incompatible shared state. Maintain separate migrations/coordination for schema changes. No zero-downtime guarantee is made for the first proxy installation, a crashed proxy, process-local transient state across navigation, or untracked long-lived jobs. Production process recovery/autostart still needs an independently supervised proxy and backend service; this implementation does not yet provide Windows startup integration.

Tests: `node --test dev/bluegreen/proxy.test.mjs`. For a built immutable candidate, run `VESPER_BG_TEST_RELEASE=<id> node --test dev/bluegreen/integration.test.mjs` in Git Bash. That starts real Rust behind an ephemeral local proxy, serves `/health` and the UI, and stops the isolated backend afterward. These tests do not replace a full end-to-end migration test with live Pi sessions.
