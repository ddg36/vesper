# Home Control Center · Phase 9 · Continuity

Phase 9 turns Home into a continuity surface instead of a metrics dashboard.

## New contracts

- `ActivityRegistry` asks modules what work is alive *right now*.
- `ResumeRegistry` asks modules what work can be resumed later.
- Both contracts live on `HomeModule` (`activity(context)` / `resume(context)`) so the shell does not contain module-specific conditionals.
- Registry context can include instance state plus local/server/browser data without coupling modules to HomeShell.

## UI

- A quiet `En curso` strip only exists when something is actually active.
- Agent publishes running / attention / error state.
- Launchpad publishes running local launchers.
- Search contains a compact `Continuar` list sourced from ResumeRegistry.
- AI Chat publishes its persisted chat title into its Home instance so resume entries remain human-readable.
- Agent resume entries use the persisted objective and runtime/result state.

## Navigation

A continuity item opens the exact `moduleId + instanceId`. Middle click opens that same instance in a separate Home tab. `openModuleInTab()` now accepts an explicit instance id instead of silently switching to the most recent instance.

## Deliberate exclusions

- No Prompt/Prompt Studio work.
- No browser/CDP/navigation tooling changes.
- No always-on metrics/widgets.
- No polling/heartbeat/continuous visual effects.

Next logical layer: Edit Home ergonomics + pin/reorder/open strategies, then capability discovery and richer Launchpad services.
