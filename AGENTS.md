# Vesper repository instructions

**Read `docs/ARCHITECTURE.md` in full once per conversation before the first Vesper code or build task.** Reuse that reading from the conversation context or its preserved summary for subsequent tasks and resumptions. Do not reread the entire document on each turn, task change or context reset. Revisit only sections that changed or are needed to resolve a specific uncertainty.

The architecture document is authoritative on module ownership, Rust/TSX mirroring, UI composition, i18n, visual Basics reuse, permissions, CSS ownership, and verification. If a proposed change conflicts with it, change the proposal rather than silently introducing an exception.

Before editing:
1. Apply the architecture already read; consult the exact relevant component contracts as needed.
2. Locate the owning feature on both sides of the Rust/TSX mirror.
3. Reuse `app/ui/components/basics/` first; do not create custom lookalikes or visual primitives inside modules.
4. Use the established i18n catalogs for all user-facing strings, and English for code and comments.
5. Verify with `node dev/check-ui.mjs`, `node dev/css-roots.mjs`, and the smallest relevant runtime tests. Do not treat passing checks as proof of architectural compliance.

**Shared input performance is a cross-module contract:** Optimize reusable `basics/input` and `basics/textarea` before patching Chat alone. Every change to typing, focus, resizing, selection, IME, paste, drag/drop or callbacks must benefit all consumers safely (Chat, Scratchpad, Wiki, ComfyUI, Settings, etc.). Keep keystrokes immediate, batch only visual measurements, and isolate expensive *module-owned* render work separately. Verify shared Basics and at least two consumers; a Chat-only fix is not proof of app-wide performance. See `docs/ARCHITECTURE.md` (Basics performance).

**Windows development preview before release:** Vite on 127.0.0.1:1420 must use freshly compiled Rust on 127.0.0.1:7780, not the installed backend. Run dev/scripts/refresh-preview-backend.ps1 to build and safely refresh only the owned development service; leave installed Vesper on :7785 intact. Verify the preview with both UI and backend checks, let the user evaluate it, then follow the full private GitHub Release procedure below. Preview evaluation is not a published version.

For completed, distributable code updates, publishing is part of the task, not a separate optional follow-up: increment the Windows package version, pass the relevant checks, build the version-matched full Setup, and publish a new immutable stable GitHub Release to the configured private repository using `dev/packaging/windows/publish-github-private.ps1`. Verify the published installer and SHA-256 manifest so installed Vesper can discover the update. Push only intended reviewed source changes; never include private runtime files or concurrent unfinished edits. If packaging or credentials block publication, report that the update is NOT available rather than treating a Git push as a release.

Keep this file short. Detailed policies belong in `docs/ARCHITECTURE.md`.
