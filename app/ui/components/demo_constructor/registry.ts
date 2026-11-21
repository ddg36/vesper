import type { BasicMeta, Props } from '/ui/components/basics/_shared/meta.ts';

const found = import.meta.glob<{ meta: BasicMeta }>('../basics/*/meta.tsx', { eager: true });

/** Every basic that can be placed, by its folder's name: found by itself, like the gallery's demos. */
export const METAS: Record<string, BasicMeta> = Object.fromEntries(
  Object.entries(found).map(([path, mod]) => [path.split('/').slice(-2)[0], mod.meta]),
);

/** The props a new block of this basic starts with. */
export const startingProps = (type: string): Props => ({ ...(METAS[type]?.props ?? {}) });
