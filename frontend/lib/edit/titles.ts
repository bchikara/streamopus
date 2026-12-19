/**
 * Title templates for the video editor (docs/editor/EDITOR_GAPS_RESEARCH.md,
 * Phase 2 item 15): opening title, lower third, chapter card, end card and
 * quote. Each one is ONE ordinary added source (a Cue widget of kind
 * `title`, drawn by components/stage/TitleView.tsx), so it is moved, timed,
 * animated, exported and undone like any other overlay. Colours and fonts
 * are brand tokens (`@accent`, `@heading`...), so a title follows the brand
 * kit; the lower third follows the brand's name tag style unless one is
 * picked.
 *
 * Placement: every template sits inside the title-safe area of the canvas.
 * 16:9 and 1:1 keep a 5% margin (EBU R95 title safe); 9:16 keeps out of the
 * phone app's own buttons (lib/stage/vertical.ts PORTRAIT_SAFE: top 13%,
 * bottom 25%). Changing the canvas re-places titles with `refitTitle`.
 *
 * Placing them on the edit and filling them from the take: titleFill.ts.
 * Checked by lib/edit/__checks__/titles.check.mjs.
 */

import { newLayer, type Layer } from '../stage/scene';
import { PORTRAIT_SAFE, SQUARE_SAFE } from '../stage/vertical';
import { round3, type EditFormat, type OverlayMotion } from './doc';

export const TITLE_LOOKS = ['opening', 'lower', 'chapter', 'end', 'quote'] as const;
export type TitleLook = (typeof TITLE_LOOKS)[number];
/** How a lower third is drawn: the brand kit's name tag style, or one picked for this title. */
export const TITLE_STYLES = ['brand', 'bar', 'pill', 'box', 'minimal'] as const;
export type TitleStyle = (typeof TITLE_STYLES)[number];

export interface TitleTemplate {
  look: TitleLook; label: string; hint: string;
  /** Seconds on screen when added. */
  sec: number; enter: OverlayMotion; exit?: OverlayMotion;
  /** Covers the whole canvas (a card), or sits in a box. */
  full: boolean;
}

/**
 * The set, kept small on purpose: what a podcast or interview needs, not a
 * style library (Clipchamp and CapCut list dozens of "cute" and "gaming"
 * styles; users of Descript and Riverside ask for a few editable, on-brand
 * ones). Calm default motions: a broadcast wipe for the lower third, fades
 * and a short rise for cards.
 */
export const TITLE_TEMPLATES: TitleTemplate[] = [
  { look: 'opening', label: 'Opening title', hint: 'Show and episode name', sec: 4, full: true, enter: { kind: 'fade', sec: 0.6 }, exit: { kind: 'fade', sec: 0.5 } },
  { look: 'lower', label: 'Lower third', hint: 'Name and role', sec: 5, full: false, enter: { kind: 'wipe', sec: 0.5, dir: 'left' }, exit: { kind: 'fade', sec: 0.4 } },
  { look: 'chapter', label: 'Chapter card', hint: 'Chapter number and title', sec: 3, full: true, enter: { kind: 'fade', sec: 0.4 }, exit: { kind: 'fade', sec: 0.4 } },
  { look: 'quote', label: 'Quote', hint: 'A line worth repeating', sec: 6, full: false, enter: { kind: 'rise', sec: 0.5 }, exit: { kind: 'fade', sec: 0.4 } },
  { look: 'end', label: 'End card', hint: 'Thanks, subscribe, links', sec: 6, full: true, enter: { kind: 'rise', sec: 0.6 } },
];
export const templateOf = (look: TitleLook): TitleTemplate => TITLE_TEMPLATES.find((t) => t.look === look) ?? TITLE_TEMPLATES[1];

const PX: Record<EditFormat, { w: number; h: number }> = { landscape: { w: 1920, h: 1080 }, portrait: { w: 1080, h: 1920 }, square: { w: 1080, h: 1080 } };
const TEXT_MARGIN = 5;
export interface Safe { top: number; bottom: number; side: number }

/** Where text may go on each canvas, percent from each edge. */
export function titleSafe(format: EditFormat): Safe {
  const s = format === 'portrait' ? PORTRAIT_SAFE : format === 'square' ? SQUARE_SAFE : { top: 0, bottom: 0, side: 0 };
  return { top: Math.max(TEXT_MARGIN, s.top), bottom: Math.max(TEXT_MARGIN, s.bottom), side: Math.max(TEXT_MARGIN, s.side) };
}

/** The canvas a stage of this size is (the title renderer only knows pixels). */
export const formatOfCanvas = (c: { w: number; h: number }): EditFormat => (c.w > c.h * 1.1 ? 'landscape' : c.h > c.w * 1.1 ? 'portrait' : 'square');

/** Box templates: share of the canvas width and the box's shape (width / height in pixels). */
const BOX: Record<'lower' | 'quote', { w: Record<EditFormat, number>; aspect: Record<EditFormat, number> }> = {
  lower: { w: { landscape: 42, portrait: 80, square: 66 }, aspect: { landscape: 4.4, portrait: 4.4, square: 4.4 } },
  // Taller on 9:16, where a quote has the narrow width to wrap in.
  quote: { w: { landscape: 64, portrait: 88, square: 84 }, aspect: { landscape: 3.2, portrait: 2.2, square: 2.8 } },
};
const boxAspect = (look: TitleLook, format: EditFormat) => BOX[look === 'quote' ? 'quote' : 'lower'].aspect[format];
/** Gap between a box and the bottom of the safe area, percent of the canvas height. */
const LIFT = 3;

/** Where a template sits on a canvas when added. */
export function titleBox(look: TitleLook, format: EditFormat): Pick<Layer, 'x' | 'y' | 'w' | 'h'> {
  if (templateOf(look).full) return { x: 0, y: 0, w: 100, h: 100 };
  const box = BOX[look === 'quote' ? 'quote' : 'lower'];
  const safe = titleSafe(format);
  const w = box.w[format];
  const h = round3(((w / 100) * PX[format].w / box.aspect[format] / PX[format].h) * 100);
  const x = look === 'quote' ? round3((100 - w) / 2) : safe.side + 1;
  return { x, y: round3(100 - safe.bottom - LIFT - h), w, h };
}

export const isTitle = (l: Pick<Layer, 'type' | 'props'>): boolean => l.type === 'widget' && l.props.kind === 'title';
export const lookOf = (l: Pick<Layer, 'props'>): TitleLook => ((TITLE_LOOKS as readonly string[]).includes(String(l.props.look)) ? (l.props.look as TitleLook) : 'lower');
const isFull = (l: Pick<Layer, 'x' | 'y' | 'w' | 'h'>) => l.x <= 1 && l.y <= 1 && l.w >= 98 && l.h >= 98;

/** The words a template starts with. */
export interface TitleFill { title?: string; subtitle?: string; text?: string; person?: string }

const WORDS: Record<TitleLook, Required<Omit<TitleFill, 'person'>>> = {
  opening: { title: 'Episode title', subtitle: 'With a special guest', text: '' },
  lower: { title: 'Their name', subtitle: 'What they do', text: '' },
  chapter: { title: 'Chapter title', subtitle: '', text: 'Chapter 1' },
  quote: { title: 'A line worth repeating.', subtitle: '', text: '' },
  end: { title: 'Thanks for watching', subtitle: 'Subscribe for new episodes', text: 'yoursite.com' },
};

/** A template as a layer for a canvas, in brand tokens, with its words. */
export function buildTitle(look: TitleLook, format: EditFormat, fill: TitleFill = {}): Layer {
  const t = templateOf(look);
  const words = WORDS[look];
  const base = newLayer('widget');
  const card = t.full;
  return {
    ...base, ...titleBox(look, format), name: t.label,
    flipH: false, flipV: false, volume: 1, muted: false, filters: [],
    props: {
      ...base.props, kind: 'title', look, style: 'brand', font: '@heading', logo: look === 'opening' || look === 'end', person: fill.person ?? '',
      title: fill.title ?? words.title, subtitle: fill.subtitle ?? words.subtitle, text: fill.text ?? words.text,
      color: '@text', accent: '@accent', background: card ? (look === 'chapter' ? '@background:eb' : '@background') : '@background:e6', size: 1,
    },
  };
}

/**
 * A title placed for one canvas, moved to another. A card stays full; a box
 * keeps its shape in pixels, grows or shrinks as the template does between
 * the two canvases, keeps its distance from the nearer safe edges (or stays
 * centred), and always ends inside the safe area.
 */
export function refitTitle(layer: Layer, from: EditFormat, to: EditFormat): Layer {
  if (from === to || isFull(layer)) return layer;
  const look = lookOf(layer);
  const sf = titleSafe(from), st = titleSafe(to);
  const safeW = 100 - st.side * 2, safeH = 100 - st.top - st.bottom;
  const shape = (layer.w * PX[from].w) / (layer.h * PX[from].h);
  // Untouched shape: the template's own shape on the new canvas; reshaped by hand: kept.
  const aspect = Math.abs(shape - boxAspect(look, from)) < 0.05 ? boxAspect(look, to) : shape;
  let w = Math.min(safeW, layer.w * (titleBox(look, to).w / titleBox(look, from).w));
  let h = ((w / 100) * PX[to].w / aspect / PX[to].h) * 100;
  if (h > safeH) { h = safeH; w = ((h / 100) * PX[to].h * aspect / PX[to].w) * 100; }
  // Kept: the gap to the nearer safe edge (or centred when it was), in canvas percent.
  const mid = layer.x + layer.w / 2;
  const x0 = Math.abs(mid - 50) < 3 ? 50 - w / 2 : mid < 50 ? st.side + (layer.x - sf.side) : 100 - st.side - (100 - sf.side - (layer.x + layer.w)) - w;
  const x = clamp(x0, st.side, 100 - st.side - w);
  const nearBottom = layer.y + layer.h / 2 > 50;
  const y0 = nearBottom ? 100 - st.bottom - (100 - sf.bottom - (layer.y + layer.h)) - h : st.top + (layer.y - sf.top);
  const y = clamp(y0, st.top, 100 - st.bottom - h);
  return { ...layer, x: round3(x), y: round3(y), w: round3(w), h: round3(h) };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Whether a title's box is inside the safe area of a canvas (a card counts: its text is laid out inside it). */
export function insideSafe(layer: Pick<Layer, 'x' | 'y' | 'w' | 'h'>, format: EditFormat): boolean {
  if (isFull(layer)) return true;
  const s = titleSafe(format);
  const e = 0.01;
  return layer.x >= s.side - e && layer.y >= s.top - e && layer.x + layer.w <= 100 - s.side + e && layer.y + layer.h <= 100 - s.bottom + e;
}
