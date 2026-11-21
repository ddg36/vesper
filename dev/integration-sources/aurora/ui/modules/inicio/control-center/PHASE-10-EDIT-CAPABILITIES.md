# Home Control Center · Phase 10

Phase 10 keeps Home as an operational shell. It does not add dashboard widgets or move Prompt features into Home.

## Edit Home mode

The `Edit Home` surface is a separate mode. The live module tree stays mounted underneath it when its lifecycle policy requires persistence, so a running Agent or shared AI Chat runtime is not destroyed while the user customizes the shell. Modules receive `active=false` during editing so hidden surfaces do not keep interactive focus.

Persisted layout controls:

- module order;
- visible / hidden modules;
- pinned modules;
- primary-click opening strategy (`current`, `new-tab`, `background`).

Pinned modules are resolved before unpinned modules in the normal Home nav. Hiding a pinned module unpins it. Pinning a hidden module makes it visible. Home refuses to hide the final visible module.

`Alt+1…5` remains an explicit internal Home navigation shortcut and intentionally ignores the configured click strategy. Ctrl/Cmd+click and middle-click also keep their explicit tab semantics.

The layout state moved to schema version 2 while retaining the existing `aurora_home_control_center_state_v1` storage key so Phase 1-9 state migrates in place.

## Capability Discovery v1

`CapabilityRegistry` is the read model for things Aurora can currently expose. Sources replace their own records atomically so browser and server discovery can evolve independently.

The first server endpoint is:

`GET /home/capabilities`

It performs bounded, read-only discovery. Phase 10 intentionally does **not** scan ports, processes, LAN devices or arbitrary directories. It reports a small set of known capabilities such as:

- Aurora Server;
- configured local workspace;
- local launcher service;
- system shell;
- Git;
- Python;
- Node.js;
- Bash or PowerShell depending on the platform.

The extension contributes browser-side capabilities for its connection, tabs and bookmarks. There is no heartbeat: refresh happens on Home load, connection changes, or explicit user refresh.

Every capability includes origin and risk metadata (`read`, `write`, `irreversible`) even when Phase 10 only renders discovery. This is groundwork for the later safety/permission layer.

## Launchpad integration

Launchpad is the first consumer of `CapabilityRegistry`. It shows a compact `Disponible en Aurora` list rather than creating permanent Home widgets. The list is informational in this phase; it does not introduce generic process execution or an unauthenticated local command API.

## Performance / lifecycle

- no new intervals;
- no heartbeat;
- no port scanner;
- no backdrop blur;
- no infinite animation;
- Edit Home uses `display:none` for the live surface instead of unmounting its module tree;
- capability discovery is event/user driven.

## Next boundary

Phase 10 deliberately stops before generic OS actions. Future capabilities should be attached through typed actions and the READ / WRITE / IRREVERSIBLE policy rather than turning `localhost` into implicit authority.
