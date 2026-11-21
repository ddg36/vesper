// What a lightbox edit is (quarter turns and mirrors) and how it is drawn:
// the same transform on screen (CSS) and when saved (canvas).

export interface Edit {
  /** Quarter turns clockwise, 0..3. */
  turns: number;
  flipX: boolean;
  flipY: boolean;
}

export const NO_EDIT: Edit = { turns: 0, flipX: false, flipY: false };

export const rotate = (edit: Edit, by: 1 | -1): Edit => ({ ...edit, turns: (edit.turns + by + 4) % 4 });

export const edited = (edit: Edit) => edit.turns !== 0 || edit.flipX || edit.flipY;

/** Size of the saved image: a quarter turn swaps width and height. */
export const editedSize = (width: number, height: number, edit: Edit) => (edit.turns % 2 ? { width: height, height: width } : { width, height });

/** The on-screen transform: pan, zoom, then the edit (as the canvas applies it). */
export const cssTransform = (edit: Edit, zoom: number, pan: { x: number; y: number }) =>
  `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${edit.turns * 90}deg) scale(${edit.flipX ? -1 : 1}, ${edit.flipY ? -1 : 1})`;
