# Vesper Browser Navigation — Phase 8

Vesper in Chrome now separates observation from action:

- DOM/scripting is used to observe the page and resolve an element.
- Real interactions are dispatched through Chrome DevTools Protocol input commands.
- `read` returns both transient numeric `idx` and semantic `ref` identifiers, plus role/state/bounds.
- click/type/hover reject stale snapshot identities and re-resolve the target before acting.
- password inputs are never indexed.
- irreversible clicks remain gated; the CDP action layer re-checks risk to close the TOCTOU gap.
- Enter is not available through the normal key tool because it can submit/confirm. `key_confirm` requires live approval.
- screenshot/move/click_xy account for devicePixelRatio before hit-testing and clicking.
- explicit navigation primitives exist for navigate/back/forward/reload/wait.
- `wait` polls only for the duration of the requested operation; no idle watcher is installed.
- the visual activity indicator uses static gradient side rails with no perpetual animation, blur or large shadow layers.

The LLM workspace ownership check remains in the background dispatcher before every page operation.
