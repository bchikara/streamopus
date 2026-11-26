import type { Layer, Scene } from './scene';

/**
 * The whiteboard on the stream (tracker web-whiteboard), from the show state
 * (backend showState `board`, filled from the whiteboard store). Two ways,
 * like StreamYard's and Teams' content layouts:
 * - full: the board fills the picture; the people stay out of it.
 * - side: the board on the left at 16:9, the people in a column on the right
 *   (each person source and the guest grid placed one under another).
 * Only the copy that is drawn changes; the saved scene is never touched.
 * Pure: checked by lib/stage/__checks__/whiteboard.check.mjs.
 */

export type BoardAir = { mode: 'full' | 'side' };

export function readBoardAir(raw: unknown): BoardAir | null {
  if (!raw || typeof raw !== 'object') return null;
  const mode = (raw as { mode?: unknown }).mode;
  return mode === 'full' || mode === 'side' ? { mode } : null;
}

const PEOPLE: readonly string[] = ['person', 'grid', 'screen'];
export const BOARD_LAYER_ID = 'show-board';
/** Side by side: the board's box (16:9 on the 16:9 canvas) and the people's column. */
export const SIDE_BOARD = { x: 2, y: 17, w: 64, h: 64 };
export const SIDE_COLUMN = { x: 68, y: 4, w: 30, h: 92 };

const boardLayer = (at: Pick<Layer, 'x' | 'y' | 'w' | 'h'>): Layer => ({
  id: BOARD_LAYER_ID, type: 'widget', name: 'Whiteboard', ...at, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 },
  opacity: 1, radius: 0, visible: true, locked: true, props: { kind: 'whiteboard' },
});

/** The scene with the whiteboard on air, or the scene as it was. */
export function applyBoard(scene: Scene, raw: unknown): Scene {
  const air = readBoardAir(raw);
  if (!air) return scene;
  if (air.mode === 'full') {
    const layers = scene.layers.map((l) => (PEOPLE.includes(l.type) && l.visible ? { ...l, visible: false } : l));
    return { ...scene, layers: [...layers, boardLayer({ x: 0, y: 0, w: 100, h: 100 })] };
  }
  const people = scene.layers.filter((l) => PEOPLE.includes(l.type) && l.visible && l.type !== 'screen');
  const gap = 1.5;
  const each = people.length ? (SIDE_COLUMN.h - gap * (people.length - 1)) / people.length : 0;
  const layers = scene.layers.map((l) => {
    if (l.type === 'screen') return l.visible ? { ...l, visible: false } : l;
    const i = people.indexOf(l);
    if (i < 0) return l;
    return { ...l, x: SIDE_COLUMN.x, y: SIDE_COLUMN.y + i * (each + gap), w: SIDE_COLUMN.w, h: each, rotation: 0 };
  });
  return { ...scene, layers: [...layers, boardLayer(SIDE_BOARD)] };
}
