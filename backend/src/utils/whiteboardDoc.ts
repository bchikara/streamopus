/**
 * The studio whiteboard (tracker web-whiteboard): one shared document per
 * session, made of pages of items (pen and highlighter strokes, lines,
 * arrows, rectangles, ellipses, text and sticky notes). The server keeps the
 * ordered log: every accepted op gets the next `seq`, so every screen applies
 * the same ops in the same order and ends with the same board.
 *
 * Coordinates are page units on a PAGE_W x PAGE_H page (16:9), so the studio,
 * the stream renderer, the Library and the PNG/PDF export draw the same board
 * at any size, and the eraser measures distances the same way across and down.
 *
 * This file is shared word for word: backend utils/whiteboardDoc.ts and
 * frontend lib/stage/whiteboardDoc.ts (checked equal by the whiteboard check).
 * Pure: no imports, no clock, no randomness.
 */

export const PAGE_W = 1600;
export const PAGE_H = 900;
export const MAX_PAGES = 20;
export const MAX_ITEMS = 1000;
export const MAX_STROKE_POINTS = 2000;
export const MAX_POINTS_PER_OP = 256;
export const MAX_OPS_PER_BATCH = 40;
export const MAX_TEXT = 500;
export const MAX_LOG = 200;
export const MAX_HISTORY = 100;
export const NOTE_SIZE = 220;
export const NOTE_FILL = '#FFF3A3';
export const NOTE_TEXT_SIZE = 24;

export type StrokeKind = 'pen' | 'hl';
export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse';
export type BoardRole = 'host' | 'producer' | 'guest';
export type AirMode = 'off' | 'full' | 'side';

export interface StrokeItem { id: string; by: string; k: StrokeKind; c: string; w: number; pts: number[] }
export interface ShapeItem { id: string; by: string; k: ShapeKind; c: string; w: number; x1: number; y1: number; x2: number; y2: number }
export interface TextItem { id: string; by: string; k: 'text'; c: string; x: number; y: number; s: number; text: string }
export interface NoteItem { id: string; by: string; k: 'note'; c: string; x: number; y: number; text: string }
export type Item = StrokeItem | ShapeItem | TextItem | NoteItem;

export const isStroke = (it: Item): it is StrokeItem => it.k === 'pen' || it.k === 'hl';
export const isShape = (it: Item): it is ShapeItem => it.k === 'line' || it.k === 'arrow' || it.k === 'rect' || it.k === 'ellipse';

export interface Page { id: string; items: Item[] }
export interface BoardDoc { pages: Page[]; page: string; open: boolean; air: AirMode; drawers: string[] }

export type BoardOp =
  | { t: 'add'; p: string; item: Item }
  | { t: 'pts'; p: string; id: string; pts: number[] }
  | { t: 'move'; p: string; ids: string[]; dx: number; dy: number }
  | { t: 'text'; p: string; id: string; text: string }
  | { t: 'del'; p: string; ids: string[] }
  | { t: 'restore'; p: string; items: Item[]; at: number[] }
  | { t: 'clear'; p: string }
  | { t: 'page:add'; id: string }
  | { t: 'page:go'; p: string }
  | { t: 'open'; on: boolean }
  | { t: 'air'; mode: AirMode }
  | { t: 'drawer'; user: string; on: boolean };

/** One op in the server's order: `by` who sent it, `cid` the sender's own id for it (to drop its local copy). */
export interface LogEntry { seq: number; by: string; cid: string; op: BoardOp }
/** An undoable step: the op that was applied and the op that takes it back. */
export interface HistoryStep { op: BoardOp; inv: BoardOp }
export interface BoardHistory { undo: Record<string, HistoryStep[]>; redo: Record<string, HistoryStep[]> }
/** What the server stores: the board, its seq, the recent log (for catching up) and each person's undo and redo. */
export interface BoardState { doc: BoardDoc; seq: number; log: LogEntry[]; hist: BoardHistory }

export const FIRST_PAGE = 'p1';
export const emptyDoc = (): BoardDoc => ({ pages: [{ id: FIRST_PAGE, items: [] }], page: FIRST_PAGE, open: false, air: 'off', drawers: [] });
export const emptyState = (): BoardState => ({ doc: emptyDoc(), seq: 0, log: [], hist: { undo: {}, redo: {} } });

const ID = /^[\w-]{1,24}$/;
const USER = /^[0-9a-f]{24}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const STROKES: readonly string[] = ['pen', 'hl'];
const SHAPES: readonly string[] = ['line', 'arrow', 'rect', 'ellipse'];
const AIRS: readonly string[] = ['off', 'full', 'side'];

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const r1 = (n: number): number => Math.round(n * 10) / 10;
const px = (n: unknown): number => r1(clamp(isNum(n) ? n : 0, 0, PAGE_W));
const py = (n: unknown): number => r1(clamp(isNum(n) ? n : 0, 0, PAGE_H));
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isId).slice(0, MAX_ITEMS) : []);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Plain text: no control characters except new lines and tabs, bounded. */
export function cleanText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, MAX_TEXT);
}

/** Flat [x, y, x, y, ...] in page units, clamped and rounded, at most MAX_POINTS_PER_OP pairs. */
export function cleanPts(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  const pairs = Math.min(MAX_POINTS_PER_OP, Math.floor(raw.length / 2));
  for (let i = 0; i < pairs; i++) {
    const x = raw[i * 2];
    const y = raw[i * 2 + 1];
    if (isNum(x) && isNum(y)) out.push(px(x), py(y));
  }
  return out;
}

/** An item as sent by a client: shape checked, numbers bounded; `by` is set by the server, never trusted. */
export function cleanItem(raw: unknown, by: string): Item | null {
  if (!isObj(raw) || !isId(raw.id) || typeof raw.c !== 'string' || !HEX.test(raw.c)) return null;
  const k = String(raw.k);
  const base = { id: raw.id, by, c: raw.c };
  if (STROKES.includes(k)) {
    const pts = cleanPts(raw.pts);
    return pts.length ? { ...base, k: k as StrokeKind, w: r1(clamp(isNum(raw.w) ? raw.w : 4, 1, 60)), pts } : null;
  }
  if (SHAPES.includes(k)) {
    return { ...base, k: k as ShapeKind, w: r1(clamp(isNum(raw.w) ? raw.w : 4, 1, 60)), x1: px(raw.x1), y1: py(raw.y1), x2: px(raw.x2), y2: py(raw.y2) };
  }
  if (k === 'text') {
    const text = cleanText(raw.text);
    return text.trim() ? { ...base, k: 'text', x: px(raw.x), y: py(raw.y), s: r1(clamp(isNum(raw.s) ? raw.s : 40, 12, 160)), text } : null;
  }
  if (k === 'note') return { ...base, k: 'note', x: px(raw.x), y: py(raw.y), text: cleanText(raw.text) };
  return null;
}

function cleanDrawOp(o: Record<string, unknown>, by: string): BoardOp | null {
  if (!isId(o.p)) return null;
  const p = o.p;
  switch (o.t) {
    case 'add': { const item = cleanItem(o.item, by); return item ? { t: 'add', p, item } : null; }
    case 'pts': { const pts = cleanPts(o.pts); return isId(o.id) && pts.length ? { t: 'pts', p, id: o.id, pts } : null; }
    case 'move': {
      const list = ids(o.ids);
      if (!list.length || !isNum(o.dx) || !isNum(o.dy)) return null;
      return { t: 'move', p, ids: list, dx: r1(clamp(o.dx, -PAGE_W, PAGE_W)), dy: r1(clamp(o.dy, -PAGE_H, PAGE_H)) };
    }
    case 'text': return isId(o.id) ? { t: 'text', p, id: o.id, text: cleanText(o.text) } : null;
    case 'del': { const list = ids(o.ids); return list.length ? { t: 'del', p, ids: list } : null; }
    case 'clear': return { t: 'clear', p };
    case 'page:go': return { t: 'page:go', p };
    default: return null;
  }
}

/**
 * Only well-formed ops a client may send, bounded in count; anything else is
 * dropped. `restore` is never accepted from a client: only undo and redo make it.
 */
export function sanitizeOps(raw: unknown, by: string): BoardOp[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_OPS_PER_BATCH).flatMap((r): BoardOp[] => {
    if (!isObj(r)) return [];
    if (r.t === 'page:add') return isId(r.id) ? [{ t: 'page:add', id: r.id }] : [];
    if (r.t === 'open') return typeof r.on === 'boolean' ? [{ t: 'open', on: r.on }] : [];
    if (r.t === 'air') return AIRS.includes(String(r.mode)) ? [{ t: 'air', mode: r.mode as AirMode }] : [];
    if (r.t === 'drawer') return typeof r.user === 'string' && USER.test(r.user) && typeof r.on === 'boolean' ? [{ t: 'drawer', user: r.user, on: r.on }] : [];
    const op = cleanDrawOp(r, by);
    return op ? [op] : [];
  });
}

// Permissions (tracker web-whiteboard): the host and producers draw and run the board; a guest draws once
// the host or a producer switched on "Can draw on whiteboard" for them; only the host clears a page.

export const mayRun = (role: BoardRole | null | undefined): boolean => role === 'host' || role === 'producer';
export function mayDraw(role: BoardRole | null | undefined, userId: string | undefined, drawers: readonly string[]): boolean {
  if (mayRun(role)) return true;
  return role === 'guest' && Boolean(userId) && drawers.includes(String(userId));
}
export const mayClear = (role: BoardRole | null | undefined): boolean => role === 'host';
const DRAW_OPS: readonly string[] = ['add', 'pts', 'move', 'text', 'del'];

/** Whether this person may send this op. */
export function mayOp(role: BoardRole | null | undefined, userId: string | undefined, doc: BoardDoc, op: BoardOp): boolean {
  if (DRAW_OPS.includes(op.t)) return mayDraw(role, userId, doc.drawers);
  if (op.t === 'clear') return mayClear(role);
  if (op.t === 'restore') return false;
  return mayRun(role);
}

// Geometry and hit testing

const moveItem = (it: Item, dx: number, dy: number): Item => {
  if (isStroke(it)) return { ...it, pts: it.pts.map((v, i) => (i % 2 ? py(v + dy) : px(v + dx))) };
  if (it.k === 'text' || it.k === 'note') return { ...it, x: px(it.x + dx), y: py(it.y + dy) };
  return { ...it, x1: px(it.x1 + dx), y1: py(it.y1 + dy), x2: px(it.x2 + dx), y2: py(it.y2 + dy) };
};

/** A note's or text's lines: the author's line breaks, long lines wrapped at about `chars` characters. */
/**
 * A row of wrapped text and what joined it to the next row in the original:
 * a space (a soft wrap at a space, or a line break) or nothing (a word longer
 * than a row, cut). Drawn as one SVG tspan per row, `text + join` keeps the
 * words apart for copying and assistive technology, which read the rows as
 * one run.
 */
export interface WrapRow { text: string; join: '' | ' ' }

export function wrapRows(text: string, chars: number): WrapRow[] {
  const out: WrapRow[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (next.length > chars && line) { out.push({ text: line, join: ' ' }); line = word; } else line = next;
      while (line.length > chars) { out.push({ text: line.slice(0, chars), join: '' }); line = line.slice(chars); }
    }
    out.push({ text: line, join: ' ' });
  }
  if (out.length) out[out.length - 1] = { ...out[out.length - 1], join: '' };
  return out;
}

export function wrapLines(text: string, chars: number): string[] {
  return wrapRows(text, chars).map((r) => r.text);
}

export const NOTE_CHARS = 15;
const CHAR_W = 0.56;
const LINE_H = 1.25;

export interface Box { x: number; y: number; w: number; h: number }

export function bounds(it: Item): Box {
  if (it.k === 'note') return { x: it.x, y: it.y, w: NOTE_SIZE, h: NOTE_SIZE };
  if (it.k === 'text') {
    const lines = it.text.split('\n');
    const longest = Math.max(1, ...lines.map((l) => l.length));
    return { x: it.x, y: it.y, w: longest * it.s * CHAR_W, h: lines.length * it.s * LINE_H };
  }
  if (isStroke(it)) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i + 1 < it.pts.length; i += 2) {
      x0 = Math.min(x0, it.pts[i]); x1 = Math.max(x1, it.pts[i]);
      y0 = Math.min(y0, it.pts[i + 1]); y1 = Math.max(y1, it.pts[i + 1]);
    }
    const pad = it.w / 2;
    return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + it.w, h: y1 - y0 + it.w };
  }
  return { x: Math.min(it.x1, it.x2), y: Math.min(it.y1, it.y2), w: Math.abs(it.x2 - it.x1), h: Math.abs(it.y2 - it.y1) };
}

/** Distance from (x, y) to the segment a-b, in page units. */
export function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp(((x - ax) * dx + (y - ay) * dy) / len2, 0, 1);
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

function ellipseHit(it: ShapeItem, x: number, y: number, r: number): boolean {
  const cx = (it.x1 + it.x2) / 2, cy = (it.y1 + it.y2) / 2;
  const rx = Math.max(1, Math.abs(it.x2 - it.x1) / 2), ry = Math.max(1, Math.abs(it.y2 - it.y1) / 2);
  // Distance to the outline, approximated along the ray from the centre (exact on circles, close on flat ellipses).
  const ang = Math.atan2((y - cy) / ry, (x - cx) / rx);
  const ex = cx + rx * Math.cos(ang), ey = cy + ry * Math.sin(ang);
  return Math.hypot(x - ex, y - ey) <= r + it.w / 2;
}

/**
 * Whether a pointer at (x, y) with radius r touches the item. Strokes, lines
 * and outlines are hit on the ink (not the empty inside of a rectangle, the
 * way Excalidraw's and Miro's erasers work); text and notes anywhere on them.
 */
export function hitItem(it: Item, x: number, y: number, r: number): boolean {
  if (it.k === 'text' || it.k === 'note') {
    const b = bounds(it);
    return x >= b.x - r && x <= b.x + b.w + r && y >= b.y - r && y <= b.y + b.h + r;
  }
  const reach = r + it.w / 2;
  if (isStroke(it)) {
    if (it.pts.length === 2) return Math.hypot(x - it.pts[0], y - it.pts[1]) <= reach;
    for (let i = 0; i + 3 < it.pts.length; i += 2) {
      if (segDist(x, y, it.pts[i], it.pts[i + 1], it.pts[i + 2], it.pts[i + 3]) <= reach) return true;
    }
    return false;
  }
  if (it.k === 'line' || it.k === 'arrow') return segDist(x, y, it.x1, it.y1, it.x2, it.y2) <= reach;
  if (it.k === 'ellipse') return ellipseHit(it, x, y, r);
  const { x1, y1, x2, y2 } = it;
  return [[x1, y1, x2, y1], [x2, y1, x2, y2], [x2, y2, x1, y2], [x1, y2, x1, y1]].some(([a, b, c, d]) => segDist(x, y, a, b, c, d) <= reach);
}

/** Items under the pointer, topmost (last drawn) first. */
export function itemsAt(page: Page | undefined, x: number, y: number, r: number): string[] {
  if (!page) return [];
  const out: string[] = [];
  for (let i = page.items.length - 1; i >= 0; i--) if (hitItem(page.items[i], x, y, r)) out.push(page.items[i].id);
  return out;
}

// The reducer

const withPage = (doc: BoardDoc, p: string, change: (items: Item[]) => Item[]): BoardDoc => {
  const at = doc.pages.findIndex((x) => x.id === p);
  if (at < 0) return doc;
  const items = change(doc.pages[at].items);
  if (items === doc.pages[at].items) return doc;
  const pages = doc.pages.slice();
  pages[at] = { id: p, items };
  return { ...doc, pages };
};

function addPts(items: Item[], id: string, pts: number[]): Item[] {
  const at = items.findIndex((x) => x.id === id);
  const it = items[at];
  if (!it || !isStroke(it) || it.pts.length >= MAX_STROKE_POINTS * 2) return items;
  const copy = items.slice();
  copy[at] = { ...it, pts: [...it.pts, ...pts].slice(0, MAX_STROKE_POINTS * 2) };
  return copy;
}

function restore(items: Item[], back: Item[], at: number[]): Item[] {
  const have = new Set(items.map((x) => x.id));
  const out = items.slice();
  back.forEach((it, i) => {
    if (have.has(it.id) || out.length >= MAX_ITEMS) return;
    out.splice(clamp(at[i] ?? out.length, 0, out.length), 0, it);
    have.add(it.id);
  });
  return out;
}

function applyItemOp(doc: BoardDoc, op: BoardOp): BoardDoc {
  switch (op.t) {
    case 'add': return withPage(doc, op.p, (items) => (items.length >= MAX_ITEMS || items.some((x) => x.id === op.item.id) ? items : [...items, op.item]));
    case 'pts': return withPage(doc, op.p, (items) => addPts(items, op.id, op.pts));
    case 'move': {
      const set = new Set(op.ids);
      return withPage(doc, op.p, (items) => (items.some((x) => set.has(x.id)) ? items.map((x) => (set.has(x.id) ? moveItem(x, op.dx, op.dy) : x)) : items));
    }
    case 'text': return withPage(doc, op.p, (items) => (items.some((x) => x.id === op.id && (x.k === 'text' || x.k === 'note')) ? items.map((x) => (x.id === op.id && (x.k === 'text' || x.k === 'note') ? { ...x, text: op.text } : x)) : items));
    case 'del': {
      const set = new Set(op.ids);
      return withPage(doc, op.p, (items) => (items.some((x) => set.has(x.id)) ? items.filter((x) => !set.has(x.id)) : items));
    }
    case 'restore': return withPage(doc, op.p, (items) => restore(items, op.items, op.at));
    case 'clear': return withPage(doc, op.p, (items) => (items.length ? [] : items));
    default: return doc;
  }
}

/** The board after one op. Ops naming a missing page or item change nothing, so late or crossed ops are harmless. */
export function applyOp(doc: BoardDoc, op: BoardOp): BoardDoc {
  switch (op.t) {
    case 'page:add': {
      if (doc.pages.length >= MAX_PAGES || doc.pages.some((x) => x.id === op.id)) return doc;
      const at = doc.pages.findIndex((x) => x.id === doc.page) + 1;
      const pages = [...doc.pages.slice(0, at), { id: op.id, items: [] }, ...doc.pages.slice(at)];
      return { ...doc, pages, page: op.id };
    }
    case 'page:go': return doc.pages.some((x) => x.id === op.p) ? { ...doc, page: op.p } : doc;
    case 'open': return { ...doc, open: op.on, air: op.on ? doc.air : 'off' };
    case 'air': return { ...doc, air: op.mode };
    case 'drawer': {
      const has = doc.drawers.includes(op.user);
      if (has === op.on) return doc;
      return { ...doc, drawers: op.on ? [...doc.drawers, op.user] : doc.drawers.filter((u) => u !== op.user) };
    }
    default: return applyItemOp(doc, op);
  }
}

export const pageOf = (doc: BoardDoc, p?: string): Page | undefined => doc.pages.find((x) => x.id === (p ?? doc.page));
