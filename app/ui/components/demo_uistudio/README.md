# demo_uistudio

Visuals assembled by hand (code, not the Constructor) from `basics/`, shown as demos in the UI Studio gallery:
the editors (toolkits), and the views of the tabs (ai-chat, scratchpad...). A module imports them from here;
this folder never talks to the API: data comes in as props, events go out.

Anything that is a single reusable piece (a board, a slider) is a `basics/` component instead.

## Shared visual inspectors

The functional CSS and JavaScript inspector components live here, not in the
Chat Canvas implementation:

- `css-inspector/CssInspector.tsx` — property controls, shared by the standalone
  Hand-made demo and the compact `CssFileInspector.tsx` adapter.
- `css-inspector/analyze.ts` — CSS source rules and scoped patching; the host
  decides whether to apply the resulting text. Workspace Code uses Blueprints.
- `css-inspector/runtime.ts` — actual computed browser styles and accessible
  CSSOM rules for an element selected in UI Studio's same-origin preview.
- `js-inspector/JsInspector.tsx` — event tree and Copy MD, including source and
  resolved handler paths when available.
- `js-inspector/analyze.ts` — source-visible DOM and JSX event registrations.
- `js-inspector/relationships.ts` — resolution of direct local/imported handlers;
  receives a `readSource(path)` callback from its host and never accesses APIs.
- `js-inspector/JsFileInspector.tsx` — narrow file-view adapter shared by UI
  Studio Workspace Code and Chat Canvas; its source reader is host-provided.

UI Studio Workspace owns source files, editor changes, preview frames and Pi.
Chat Canvas owns its own file list, sandboxed preview and chat composer.
Neither should embed a second copy of inspector algorithms. Keep inspectors
pure and pass actual project paths, data and callbacks in through props.

When reporting static source relationships or CSSOM rule matches, do not label
them as confirmed runtime execution or a complete cascade ranking. A source
that cannot be resolved stays explicitly unresolved; its project files remain
editable using the original Code mode.
