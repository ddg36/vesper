# Phase 8 — Independent tabs and surface lifecycle

- Home instances are shared across Home surfaces through persisted InstanceManager state.
- BroadcastChannel coordinates focus/background/suspend without a permanent heartbeat.
- A module opened with middle-click or `Abrir aparte` keeps the same `homeInstance`.
- Extension mode opens a real Chrome tab through the background service worker, including true background opening.
- `newtab.html` forwards `homeMode` and `homeInstance` to the Aurora iframe.
- Closing/hiding a surface updates only the instance lifecycle; active Agent runtime state remains protected by the module keepAlive policy.
- No polling timer is introduced for surface coordination.
