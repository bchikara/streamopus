import { FONTS, isColorToken } from './brandSchema';
import { sanitizeCaptionLook, type CaptionLook } from './captionSchema';
import { EDIT_FORMATS, EXPORT_PRESETS, LAYOUT_KINDS, LOUDNESS, type EditDoc } from './editSchema';
import { sanitizeLook, type TransitionLook } from './editTransitions';
import { sanitizeMotion, type OverlayMotion } from './overlayMotion';
import { COLOR_KEYS, LIMITS, type Picture } from './picture';
import { cleanAmount, sanitizeVoice, type VoiceFx } from './voiceFx';

/**
 * An edit template (EditTemplate.look): the LOOK of an edit, never its content. Mirrors frontend
 * lib/edit/templates.ts, which makes one from an edit (extractTemplate) and applies one
 * (lib/edit/templateApply.ts). Everything that names a moment, a word or a person of a take is
 * left out on purpose: no clips, no cuts, no transcript words, no caption fixes, no markers, no
 * person ids, no added sources. Titles are kept as placements RELATIVE to the edit ("opening title
 * at the start", "each person's name when they first talk", "a card at each chapter", "end card
 * before the end") with their style, and only the end card keeps its words (a show's sign-off is
 * the same every episode). Sounds are kept by role (a bed under everything, an intro at the start,
 * an outro ending at the end). Research: Descript layouts keep footage and text and swap only
 * decoration; Kapwing "Save as Brand Template"; Riverside "Apply brand" (docs in the report).
 */

export const TEMPLATE_TITLE_LOOKS = ['opening', 'lower', 'chapter', 'end'] as const;
export type TemplateTitleLook = (typeof TEMPLATE_TITLE_LOOKS)[number];
export const TEMPLATE_TITLE_STYLES = ['brand', 'bar', 'pill', 'box', 'minimal'] as const;
export const SOUND_ROLES = ['bed', 'intro', 'outro'] as const;
export const FOLLOW_STYLES = ['solo', 'speaker', 'pip'] as const;
export { EXPORT_PRESETS };
export type ExportPreset = (typeof EXPORT_PRESETS)[number];
type Format = (typeof EDIT_FORMATS)[number];

export interface TemplateTitle {
  look: TemplateTitleLook;
  /** Seconds on screen. */ sec: number;
  style: (typeof TEMPLATE_TITLE_STYLES)[number]; font: string; color: string; accent: string; background: string; size: number; logo: boolean;
  /** Where its box sat, canvas percent, on the canvas `on` (absent for full-canvas cards: they cover the canvas). */
  box?: { x: number; y: number; w: number; h: number; on: Format };
  enter?: OverlayMotion; exit?: OverlayMotion;
  /** The end card's words only. */ words?: { title: string; subtitle: string; text: string };
}
export interface TemplateSound {
  role: (typeof SOUND_ROLES)[number]; src: string; name: string;
  /** Seconds inside the file. */ start: number; end: number;
  volume: number; fadeIn?: number; fadeOut?: number; duck?: boolean;
}
export type TemplateLayout = { rule: 'follow'; style: (typeof FOLLOW_STYLES)[number] } | { rule: 'all'; kind: (typeof LAYOUT_KINDS)[number] };
export interface TemplateLook {
  v: 1;
  canvas?: Format;
  layout?: TemplateLayout;
  captions?: { on: boolean; style: string; look?: CaptionLook };
  titles?: TemplateTitle[];
  transitions?: { look: TransitionLook; all: boolean };
  sounds?: TemplateSound[];
  audio?: EditDoc['audio'];
  voice?: VoiceFx;
  /** Colour only (exposure, contrast, white balance...): framing and crops belong to one camera. */
  picture?: Picture;
  exportPreset?: ExportPreset;
}

export const MAX_TEMPLATE_TITLES = 8;
export const MAX_TEMPLATE_SOUNDS = 3;
const MAX_FADE = 30;
const MAX_TITLE_SEC = 60;

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, lo: number, hi: number) => round3(Math.min(hi, Math.max(lo, n)));
const oneOf = <T extends string>(v: unknown, options: readonly T[]): T | undefined => (options.includes(v as T) ? (v as T) : undefined);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const colour = (v: unknown, d: string) => (typeof v === 'string' && (/^#[0-9a-f]{3,8}$/i.test(v) || isColorToken(v)) ? v : d);
const font = (v: unknown) => (v === '@heading' || v === '@body' || (FONTS as readonly string[]).includes(String(v)) ? String(v) : '@heading');
/** Cue's own uploaded sound or an https address (utils/editSchema.ts soundSrc). */
const soundSrc = (v: unknown) => {
  const s = typeof v === 'string' ? v.slice(0, 500) : '';
  return /^\/api\/setups\/assets\/[\w.-]+$/.test(s) || /^https:\/\/\S+$/.test(s) ? s : '';
};

function title(raw: unknown): TemplateTitle | null {
  if (!isObject(raw)) return null;
  const look = oneOf(raw.look, TEMPLATE_TITLE_LOOKS);
  if (!look) return null;
  const out: TemplateTitle = {
    look, sec: clamp(finite(raw.sec) ? raw.sec : 4, 0.5, MAX_TITLE_SEC),
    style: oneOf(raw.style, TEMPLATE_TITLE_STYLES) ?? 'brand', font: font(raw.font),
    color: colour(raw.color, '@text'), accent: colour(raw.accent, '@accent'), background: colour(raw.background, '@background'),
    size: clamp(finite(raw.size) ? raw.size : 1, 0.5, 3), logo: raw.logo === true,
  };
  const b = isObject(raw.box) ? raw.box : null;
  const on = b ? oneOf(b.on, EDIT_FORMATS) : undefined;
  if (b && on && [b.x, b.y, b.w, b.h].every(finite)) {
    const w = clamp(b.w as number, 5, 100), h = clamp(b.h as number, 3, 100);
    out.box = { x: clamp(b.x as number, 0, 100 - w), y: clamp(b.y as number, 0, 100 - h), w, h, on };
  }
  const enter = sanitizeMotion(raw.enter, 'widget');
  const exit = sanitizeMotion(raw.exit, 'widget');
  if (enter) out.enter = enter;
  if (exit) out.exit = exit;
  if (look === 'end' && isObject(raw.words)) out.words = { title: text(raw.words.title, 120), subtitle: text(raw.words.subtitle, 160), text: text(raw.words.text, 200) };
  return out;
}

/** One title per look (a template places each once, lower thirds once per person). */
function titles(raw: unknown): TemplateTitle[] {
  const out: TemplateTitle[] = [];
  for (const item of Array.isArray(raw) ? raw.slice(0, MAX_TEMPLATE_TITLES * 2) : []) {
    const t = title(item);
    if (t && !out.some((o) => o.look === t.look)) out.push(t);
  }
  return out;
}

function sounds(raw: unknown): TemplateSound[] {
  const out: TemplateSound[] = [];
  for (const item of Array.isArray(raw) ? raw.slice(0, MAX_TEMPLATE_SOUNDS * 2) : []) {
    if (!isObject(item)) continue;
    const role = oneOf(item.role, SOUND_ROLES);
    const src = soundSrc(item.src);
    if (!role || !src || !finite(item.start) || !finite(item.end) || out.some((s) => s.role === role)) continue;
    const start = clamp(item.start, 0, 24 * 3600), end = clamp(item.end, 0, 24 * 3600);
    if (end - start < 0.05) continue;
    const s: TemplateSound = { role, src, name: text(item.name, 120), start, end, volume: clamp(finite(item.volume) ? item.volume : 1, 0, 2) };
    if (finite(item.fadeIn) && item.fadeIn > 0) s.fadeIn = clamp(item.fadeIn, 0, MAX_FADE);
    if (finite(item.fadeOut) && item.fadeOut > 0) s.fadeOut = clamp(item.fadeOut, 0, MAX_FADE);
    if (typeof item.duck === 'boolean') s.duck = item.duck;
    out.push(s);
  }
  return out;
}

function layout(raw: unknown): TemplateLayout | undefined {
  if (!isObject(raw)) return undefined;
  if (raw.rule === 'follow') return { rule: 'follow', style: oneOf(raw.style, FOLLOW_STYLES) ?? 'solo' };
  const kind = oneOf(raw.kind, LAYOUT_KINDS);
  return raw.rule === 'all' && kind ? { rule: 'all', kind } : undefined;
}

/** The colour keys of a picture and its white balance; framing, crop, rotation and zoom are dropped. */
function colourOnly(raw: unknown): Picture | undefined {
  if (!isObject(raw)) return undefined;
  const p: Picture = {};
  for (const k of COLOR_KEYS) {
    const x = raw[k];
    if (finite(x) && clamp(x, LIMITS[k][0], LIMITS[k][1]) !== 0) p[k] = clamp(x, LIMITS[k][0], LIMITS[k][1]);
  }
  if (Array.isArray(raw.wb) && raw.wb.length === 3 && raw.wb.every(finite)) {
    const wb = (raw.wb as number[]).map((g) => clamp(g, LIMITS.wb[0], LIMITS.wb[1])) as [number, number, number];
    if (wb.some((g) => g !== 1)) p.wb = wb;
  }
  return Object.keys(p).length ? p : undefined;
}

function captions(raw: unknown): TemplateLook['captions'] {
  if (!isObject(raw)) return undefined;
  const style = typeof raw.style === 'string' && /^[\w-]{1,40}$/.test(raw.style) ? raw.style : 'clean';
  return { on: raw.on === true, style, ...(isObject(raw.look) ? { look: sanitizeCaptionLook(raw.look) } : {}) };
}

function audio(raw: unknown): TemplateLook['audio'] {
  if (!isObject(raw)) return undefined;
  const loudness = oneOf(raw.loudness, LOUDNESS) ?? '-16';
  const amount = cleanAmount(raw.enhanceAmount);
  return {
    loudness, ...(typeof raw.enhance === 'boolean' ? { enhance: raw.enhance } : {}), ...(raw.enhanceLevel === 'light' || raw.enhanceLevel === 'strong' ? { enhanceLevel: raw.enhanceLevel } : {}),
    ...(amount !== undefined ? { enhanceAmount: amount } : {}),
  };
}

/**
 * A clean template look from whatever was sent: only the known parts, each cleaned the way the
 * edit's own sanitizer cleans it; unknown keys (clips, words, people, markers...) are dropped.
 * Never throws. A part that is absent is not part of the template (applying it leaves that alone).
 */
export function sanitizeTemplateLook(input: unknown): TemplateLook {
  const out: TemplateLook = { v: 1 };
  if (!isObject(input)) return out;
  const canvas = oneOf(input.canvas, EDIT_FORMATS);
  if (canvas) out.canvas = canvas;
  const l = layout(input.layout);
  if (l) out.layout = l;
  const c = captions(input.captions);
  if (c) out.captions = c;
  const t = titles(input.titles);
  if (t.length) out.titles = t;
  if (isObject(input.transitions)) {
    const look = sanitizeLook(input.transitions.look);
    if (look) out.transitions = { look, all: input.transitions.all === true };
  }
  const s = sounds(input.sounds);
  if (s.length) out.sounds = s;
  const a = audio(input.audio);
  if (a) out.audio = a;
  const voice = sanitizeVoice(input.voice);
  if (voice) out.voice = voice;
  const picture = colourOnly(input.picture);
  if (picture) out.picture = picture;
  const preset = oneOf(input.exportPreset, EXPORT_PRESETS);
  if (preset) out.exportPreset = preset;
  return out;
}

/** True when a template holds nothing to apply. */
export const isEmptyLook = (look: TemplateLook): boolean => Object.keys(look).every((k) => k === 'v');

/** The uploaded sound files a template uses (to keep only the caller's own, as edits do: services/soundLibrary.ts). */
export const templateSoundSrcs = (look: TemplateLook): string[] => (look.sounds ?? []).map((s) => s.src);
