# vesper UI Studio

The place to design vesper's screens before they are code: see ideas,
compare variants side by side, keep the one you like. Decided with the
user on 2026-09-24. Ideas are marked **yes** (doing it), **later**, or
**no** (with why); add or discard freely, this file is the idea board.

## Why

- Visual back-and-forth ("change that icon", "move this") costs agent time
  and tokens. In the Studio the person sees the result and picks; a small or
  local model can build UI there, and the main agent stays on the backend.
- Aurora's UI Studio (`../ui/deactivated/modules/ui-studio/`, ~7.5k lines)
  edited **copies** of views: liking a variant meant porting it by hand, and
  copies drifted. vesper's Studio never copies.

## The tab

The **UI Studio tab** of the app (`ui/src/modules/ui-studio/`). Its bar:
**Workspace**, then the gallery's sections — **Basics**, **Ornaments**,
**Backgrounds**, **Skins**, **Blueprints** and one per module with demos.
Order agreed with the user: bring Aurora's Studio **visuals first**, make
them pretty, **then** wire the Rust logic (UML Studio is a separate thing).

- **Workspace** (built): one pane or two side by side (stacked on a phone,
  a keyboard-operable handle between them, 18–82 %); each pane picks its
  tool — **Constructor**, **Code**, **Drawing** — and has its own session.
  Local state for now; the DB with the logic.
- **Constructor** (built, all of Aurora's menu): palette (every basic of
  vesper, found by itself; 10 with editable props + screen frames; drag or
  click), layers (front / forward / backward / back), toolbar (zoom,
  center, undo / redo, snap, align ×6, spread H / V, frames Full HD /
  Laptop / Desktop / Tablet / Phone, clear, code), a canvas where blocks are
  the real basics (snap to the 8 px grid and to frames, multi-select),
  inspector (position, size, "its own size", the basic's props, duplicate,
  delete, shortcuts). Under 900 px the side panels slide in. "Code" exports
  TSX with the real components.
- **Code** and **Drawing**: next (see the board).
- **Gallery** (built; it was `dev/preview.html`): every `demo.tsx`, per
  section, nav with a filter, a guard per demo, animation timeline; Day /
  Night and the skin apply to the gallery area only.

## Blueprints (built)

A **blueprint** is a variant of a view kept as **edits**, not as a copy:
`ui/blueprints/<name>.json`

```json
{ "title": "Composer: labeled send", "about": "…", "page": "/",
  "edits": [{ "file": "ui/src/…/ComposerBar.tsx", "old": "exact text", "new": "replacement" }] }
```

- **See it:** `dev/blueprints.ts` (a Vite plugin) serves any page opened with
  `?bp=<name>` with the edits applied in memory; every import below it
  carries the query, so the whole page sees the variant and the app outside
  is untouched. No build step: Vite compiles on request, and a changed
  blueprint reloads its pages.
- **Compare:** the UI Studio's **Blueprints** section shows, per page, the page as
  it is next to every blueprint of it (A / B / C…), the real app with real
  data in each frame, at phone / tablet / desktop width. The tab uses the
  full window; a frame that does not fit is scaled down whole (a desktop
  page in miniature), its height follows the window.
- **CSS:** edits apply to CSS files too, but their `@import`s are left as
  written (Vite only inlines imports it recognises). A CSS file reached only
  through another CSS file's `@import` is not served per blueprint: edit the
  one a TSX imports.
- **Keep it ("I like it"):** the button under a variant, or `node --experimental-strip-types dev/blueprint.ts apply <name>`,
  writes the same edits to the real files, all or nothing: what was seen is
  exactly what lands. `revert <name>` puts the files back (a snapshot of each
  file before, applied only while the file is still what apply left).
  `check <name>` reports conflicts. Applied blueprints are listed under
  **Applied** with a Revert button. The buttons POST to
  `/__blueprints/<check|apply|revert>/<name>` on the dev server, which only
  answers its own pages (a browser always sends `Origin` on a POST and a page
  cannot forge it; Vite 5 answers any website, so a token in the page would
  leak).
- **Conflicts, never guesses:** an edit whose `old` text is gone or appears
  more than once stops the blueprint (the Vite overlay in the frame, `check`
  on the command line, the `blueprints` step of `dev/check.mjs`) — the same
  rule an agent's Edit follows.
- **Visual only:** edits apply to files under `ui/`; Rust and data are out
  by design. A variant that needs data the screen does not have yet is a
  normal code change first (the view's model grows), then blueprints use it.

## Rules for views, so blueprints stay easy

- Logic in `scripts/`, drawing in `view/` (the mirror rule). A view that only
  draws what it is given is easy to vary with small, anchored edits.
- Views from basics; a basic that falls short gets better (every tab gains).
- Tokens only (`var(--vesper-*)`), day and night by CSS
  (`html[data-theme-mode]`), 320px to 4K without horizontal page scroll —
  Aurora's contract, still valid.

## Ideas board

| Idea | Origin | State |
|---|---|---|
| Blueprints as edits, preview in memory, apply / revert / check | this session | **yes** (done) |
| Blueprints tab: original vs variant, widths | this session | **yes** (done; frames scale to fit, full width) |
| Workspace: one / two panes, a tool per pane, sessions | Aurora | **yes** (done) |
| Constructor: palette, layers, toolbar, canvas, inspector, code | Aurora | **yes** (done, local state) |
| The gallery inside the UI Studio | user | **yes** (done) |
| Drawing (Pizarrón): pages, frames, 7 tool groups, export, drawing → component | Aurora | **yes, next** |
| Code (Live Code) editing blueprints instead of copies | Aurora + this session | **yes**, after Drawing |
| Save the workspace and designs (tables `0008_studio`) | Aurora | **later** — the logic step |
| "I like it" / "revert" buttons in the Studio | this session | **yes** (done; guarded by `Origin`) |
| Several variants of one view at once (A / B / C / D) | user | **yes** (done: grouped by `page`) |
| Discard a blueprint from the Studio | — | **later** (delete its file for now) |
| Edit a blueprint in the Studio (its edits as a form, live reload) | user ("editor mode") | **later** |
| Blueprints written by an agent (Pi, a small local model) instead of editing files | user | **yes** — the JSON is the contract; a Pi tool can write it |
| Skins / backgrounds / themes toggles inside the frames | gallery | **later** — frames follow the person's appearance today |
| View fixtures (empty chat, long chat, tool error…) so a view renders without a backend | this session | **later** — blueprints use the real app for now |
| Promote a Constructor design or a new component to basics | Aurora | **later** — becomes "a blueprint that creates a file" |
| Live Code on an isolated copy | Aurora | **no** — copies are what blueprints replace |
| Source editor on the real files with revision check + backup | Aurora | **no** — apply / revert does it with exact edits |
| View templates | Aurora | **later** |
| AI view actions (the model drives a view) | Aurora | **later** |
| Serve blueprint previews in production | — | **no** — a dev tool |
