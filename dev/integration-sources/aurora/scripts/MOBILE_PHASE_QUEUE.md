# Aurora Hub: multi-phase ChatGPT supervisor (Vesper mobile)

This is a **separate Python controller**, not an edit of Aurora Hub / Vesper Unified. It targets exactly the existing mobile-plan ChatGPT conversation and reuses the installed **Aurora Hub 2.1.5** CDP delivery adapter. Aurora's built-in `>>` auto-continue must remain OFF in that conversation; Python refuses to run if it is ON.

## Files

- `aurora/scripts/mobile_phase_queue.py`: supervisor and commands.
- `vesper/docs/mobile/PHASE_QUEUE.json`: ordered, editable per-phase instructions and local verification commands.
- `aurora/scripts/test_mobile_phase_queue.py`: offline tests, including two consecutive phases.
- `aurora/.aurora-state/mobile_phase_queue.json`: durable phase index, request ID, status, approvals, test results.
- `aurora/.aurora-state/mobile_phase_queue.log`: structured event log, without full messages or tokens.

## Commands (Windows Python)

From `core_instruction/aurora`:

```
python scripts/mobile_phase_queue.py probe
python scripts/mobile_phase_queue.py dry-run
python scripts/mobile_phase_queue.py self-test
python scripts/test_mobile_phase_queue.py
python scripts/mobile_phase_queue.py start
python scripts/mobile_phase_queue.py status
python scripts/mobile_phase_queue.py stop
python scripts/mobile_phase_queue.py retry
python scripts/mobile_phase_queue.py recheck
python scripts/mobile_phase_queue.py approve --phase 4
```

`probe`, `dry-run`, `self-test` and `status` are non-submitting. `start` launches a detached supervisor process on the laptop. `stop` pauses it without cancelling ChatGPT's already-running task; `retry` **only resumes paused state**, retaining the last pending request so it cannot resend the same phase. `recheck` re-runs local verification for a reported-complete phase that failed a verification gate, without posting a duplicate message.

## Workflow and safety

1. A single process takes a file lock and locates the exact ChatGPT conversation, Aurora Hub service worker and browser tab. If there is no target, it retries for a bounded period before blocking.
2. It saves the phase/request ID **before** asking Aurora Hub's `AuroraCdpDeliver.deliverFeedback()` to submit a phase-specific message. If the submission is ambiguous, it **blocks** rather than blindly resending.
3. It detects the new assistant response, waits for the generation Stop control to disappear and for a stable answer. The assistant must end its own response with the unique `AURORA_PHASE_DONE:<id>:<run_id>` marker, otherwise it blocks; a declared `AURORA_PHASE_BLOCKED` also blocks.
4. After that, the supervisor runs the configured **local** verification commands (not commands suggested dynamically by ChatGPT). Only if the commands exit successfully will it advance to the next distinct phase.
5. It stops after phase 5, on failures, on manual pause or on a missing approval. Phase 4 needs explicit approval before the Android SDK/licenses/build phase; the approval flag does **not** accept any third-party license on behalf of a person.

No public network exposure, Tailscale Funnel, credential extraction, Microsoft publishing, device flash or other destructive steps are authorized by this automation. It does not guarantee work quality merely because ChatGPT wrote a success marker: tests and review remain required. Remote device and security verification can be blocked if unavailable. The supervisor depends on Chrome CDP (port 9222), the original Aurora Hub extension, and `websocket-client`. It does not restart Aurora or Vesper.

## Customizing the sequence

Edit `instruction` for each phase in `vesper/docs/mobile/PHASE_QUEUE.json`. The order is the `id` (0 to 5). Add static verification commands to `checks`; use `["node", ...]`, `["wsl.exe", ...]` or `["python", ...]` only, with explicit timeouts. `required_files` can enforce evidence files. Do not edit the currently running phase or enable the original `>>` auto-continue simultaneously.
