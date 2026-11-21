# demo_constructor

What is built with the UI Studio Constructor (no code). Each folder holds `layout.json` (the design: frames and
blocks, a container's blocks nested in `children`) and a `demo.tsx` that draws it with `Rendered`, so the gallery
lists it by itself. The Constructor saves and opens them (Save / Open in its toolbar, through the dev server);
a `demo.tsx` someone wrote is never overwritten. Hand-written visuals live in `demo_uistudio/`.

A basic can be placed in a design when it has a `meta.tsx` next to it (`basics/button/meta.tsx`): its starting
props, the fields that edit them and how it is drawn. `registry.ts` finds them by itself.
