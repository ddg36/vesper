// What the Constructor needs to draw and edit a basic: its starting props, the fields that edit them and how it is drawn.
// Each basic that can be placed has a `meta.tsx` next to it; the Constructor finds them by itself (like the demos).
export interface Field { key: string; kind: 'text' | 'number' | 'bool' | 'select'; options?: string[] }
export type Props = Record<string, string | number | boolean>;

export interface BasicMeta {
  props: Props;
  fields: Field[];
  /** Draws the basic with these props; `kids` are the nested blocks, already drawn. */
  render: (props: Record<string, any>, kids?: any[]) => any;
  /** Takes nested blocks (a row, a card). */
  container?: boolean;
  /** The tag it is exported as; by default the folder's name in PascalCase. */
  tag?: (props: Props) => string;
  /** Props the tag itself stands for (its tone, its direction): not written as attributes. */
  drawnByTag?: string[];
}

/** A list prop typed as text: "One, Two, Three" → ['One', 'Two', 'Three']. */
export const listOf = (text: unknown): string[] => String(text ?? '').split(',').map(x => x.trim()).filter(Boolean);
