# Phase 7 — Indicators + instance lifecycle

- Home navigation shows only minimal state: Agent working/attention/error/done and pending reminder count.
- Multiple-instance modules expose a compact instance picker in the contextual toolbar.
- Duplicate and close operate on persistent `InstanceManager` records.
- A running Agent cannot be closed; the user must stop it first, so its live stream is never unmounted accidentally.
- Middle-click keeps opening a module in an independent Aurora tab using the same persisted `homeInstance` identity.
- Ctrl/Cmd+click may create a fresh instance for modules that support multiple instances.
- Opening another module backgrounds the previous instance without destroying its state.

The shell remains unaware of Agent internals beyond serialized instance state.
