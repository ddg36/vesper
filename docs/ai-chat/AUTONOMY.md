# Mission autonomy

Vesper should carry a mission's context, make bounded progress independently
of the interface, and leave evidence that can be inspected. The existing
browser-driven Mission Control autopilot is not a persistent background worker.

## First phase: durable local review

Mission Control's **Propose next action** queues one local-model review.
The Rust backend claims at most one mission at a time, without a browser
connection. Queued jobs survive a restart. An optional per-mission switch enables automatic re-review after an objective or step edit; it coalesces edits for at least 10 seconds, does not loop on its own proposals, and stops when switched off. The worker skips its tick while
Pi is busy, bounds a request to 90 seconds, and records a proposal and model
without dispatching tools or marking mission steps complete. Interrupted
leases become blocked, and edits invalidate old proposals. Existing missions
remain idle until explicitly queued. User-scoped server events update the UI.

## Next phases

- Validate structured proposals with a concrete acceptance condition.
- Execute through Pi with mission-scoped permissions, cancellation, durable
  turn identity and evidence of completion.
- Establish a persistent review/execute/verify cycle with finite resource
  budgets and stop conditions. No uncontrolled self-modification or
  permission escalation.

The current phase is background planning, not autonomous tool execution.
