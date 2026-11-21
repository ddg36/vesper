# Vesper repository instructions

**Read `docs/ARCHITECTURE.md` in full once per conversation before the first Vesper code or build task.** Reuse that reading from the conversation context or its preserved summary for subsequent tasks and resumptions. Do not reread the entire document on each turn, task change or context reset. Revisit only sections that changed or are needed to resolve a specific uncertainty.

The architecture document is authoritative on module ownership, Rust/TSX mirroring, UI composition, i18n, visual Basics reuse, permissions, CSS ownership, and verification. If a proposed change conflicts with it, change the proposal rather than silently introducing an exception.

Before editing:
1. Apply the architecture already read; consult the exact relevant component contracts as needed.
2. Locate the owning feature on both sides of the Rust/TSX mirror.
3. Reuse `app/ui/components/basics/` first; do not create custom lookalikes or visual primitives inside modules.
4. Use the established i18n catalogs for all user-facing strings, and English for code and comments.
5. Verify with `node dev/check-ui.mjs`, `node dev/css-roots.mjs`, and the smallest relevant runtime tests. Do not treat passing checks as proof of architectural compliance.

Keep this file short. Detailed policies belong in `docs/ARCHITECTURE.md`.
