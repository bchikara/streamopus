/**
 * Edit templates: the LOOK of an edit kept for a show, never its content. Mirrors backend
 * utils/editTemplateSchema.ts (the server cleans every template it stores the same way).
 *
 * Research (2026-11-24): Descript layouts keep the user's footage and text and only swap the
 * decoration when applied; Kapwing's "Save as Brand Template" saves a finished project as a
 * starting point; Riverside's "Apply brand" applies a brand in one click, but its scene templates
 * cannot be edited (a common complaint, as are templates that replace your clips, CapCut, and
 * Descript users asking for a "podcast episode template" with the same intro, outro and theme music
 * each week). So a template here: is made from an edit the person already likes; holds placements
 * RELATIVE to the edit (opening title at the start, each person's name when they first talk, a
 * card at each chapter, the end card before the end, a music bed under everything); only ever adds
 * or restyles when applied (lib/edit/templateApply.ts), never removes a cut, a word or a title; and
 * a built-in one (templateBuiltins.ts) is copied before it is changed.
 * Checked by lib/edit/__checks__/templates.check.mjs.
 */

import { SOURCE_STRIDE, TAKE_SOUND, round3, totalLength, type EditDoc, type EditFormat, type LayoutKind, type OverlayMotion } from './doc';
import type { CaptionLook } from './captionLook';
import { CAPTION_PRESETS } from './captionLook';
import { COLOR_KEYS, type Picture } from './picture';
import { TRANSITION_NAMES, joinsOf } from './transitionOps';
import type { TransitionLook } from './transitions';
import type { VoiceFx } from './voiceFx';
import { EQ_PRESETS } from './voiceFx';
import { strengthLabel } from './cleanSound';
import { isTitle, lookOf as titleLookOf, TITLE_TEMPLATES, type TitleStyle } from './titles';
import { LAYOUT_LABEL } from './layouts';

export const TEMPLATE_TITLE_LOOKS = ['opening', 'lower', 'chapter', 'end'] as const;
export type TemplateTitleLook = (typeof TEMPLATE_TITLE_LOOKS)[number];
export type SoundRole = 'bed' | 'intro' | 'outro';
export type FollowStyle = 'solo' | 'speaker' | 'pip';
export type ExportPresetId = NonNullable<EditDoc['exportPreset']>;

export interface TemplateTitle {
  look: TemplateTitleLook; sec: number;
  style: TitleStyle; font: string; color: string; accent: string; background: string; size: number; logo: boolean;
  /** Where its box sat (canvas percent) on canvas `on`; absent for full-canvas cards. */
  box?: { x: number; y: number; w: number; h: number; on: EditFormat };
  enter?: OverlayMotion; exit?: OverlayMotion;
  /** The end card's words only: a show's sign-off is the same every episode. */
  words?: { title: string; subtitle: string; text: string };
}
export interface TemplateSound { role: SoundRole; src: string; name: string; start: number; end: number; volume: number; fadeIn?: number; fadeOut?: number; duck?: boolean }
export type TemplateLayout = { rule: 'follow'; style: FollowStyle } | { rule: 'all'; kind: LayoutKind };
export interface TemplateLook {
  v: 1;
  canvas?: EditFormat;
  layout?: TemplateLayout;
  captions?: { on: boolean; style: string; look?: CaptionLook };
  titles?: TemplateTitle[];
  transitions?: { look: TransitionLook; all: boolean };
  sounds?: TemplateSound[];
  audio?: EditDoc['audio'];
  voice?: VoiceFx;
  /** Colour only: framing and crops belong to one camera. */
  picture?: Picture;
  exportPreset?: ExportPresetId;
}

/** A template as the panel lists it. `builtin`: one of templateBuiltins.ts (copy it to change it). `showOnly`: kept for one show. */
/** `shared`: shared with the workspace (Templates library); `mine: false`: someone else shared it, so it is applied, never changed here. */
export interface EditTemplate { id: string; name: string; look: TemplateLook; builtin?: boolean; showOnly?: boolean; from?: string; hint?: string; shared?: boolean; mine?: boolean }

/** The parts of a template, in the order they are applied and listed. */
export const TEMPLATE_PARTS = ['canvas', 'layout', 'captions', 'titles', 'transitions', 'sounds', 'audio', 'voice', 'picture', 'exportPreset'] as const;
export type TemplatePart = (typeof TEMPLATE_PARTS)[number];
export const PART_LABEL: Record<TemplatePart, string> = {
  canvas: 'Canvas', layout: 'Layout', captions: 'Captions', titles: 'Titles', transitions: 'Transitions', sounds: 'Music and sounds',
  audio: 'Loudness and clean-up', voice: 'Voice', picture: 'Colour', exportPreset: 'Export preset',
};

const FORMAT_LABEL: Record<EditFormat, string> = { landscape: '16:9', portrait: '9:16', square: '1:1' };
const TITLE_LABEL: Record<TemplateTitleLook, string> = { opening: 'opening title', lower: 'names when people first talk', chapter: 'chapter cards', end: 'end card' };
const ROLE_LABEL: Record<SoundRole, string> = { bed: 'music bed', intro: 'intro', outro: 'outro' };
const PRESET_LABEL: Record<ExportPresetId, string> = { youtube: 'YouTube', vertical: 'Shorts, Reels, TikTok', square: 'Square', podcast: 'Podcast MP3' };
const STYLE_PROPS = ['style', 'font', 'color', 'accent', 'background', 'size', 'logo'] as const;

/** One line per part a template holds, for its card and the apply preview. */
export function describeLook(look: TemplateLook): Array<{ part: TemplatePart; text: string }> {
  const out: Array<{ part: TemplatePart; text: string }> = [];
  if (look.canvas) out.push({ part: 'canvas', text: FORMAT_LABEL[look.canvas] });
  if (look.layout) out.push({ part: 'layout', text: look.layout.rule === 'follow' ? 'Follow the speaker' : LAYOUT_LABEL[look.layout.kind] });
  if (look.captions) out.push({ part: 'captions', text: look.captions.on ? `${CAPTION_PRESETS.find((p) => p.id === look.captions?.style)?.name ?? 'Custom'} captions` : 'Captions off' });
  if (look.titles?.length) out.push({ part: 'titles', text: look.titles.map((t) => TITLE_LABEL[t.look]).join(', ') });
  if (look.transitions) out.push({ part: 'transitions', text: `${TRANSITION_NAMES[look.transitions.look.kind]} ${look.transitions.look.dur} s${look.transitions.all ? ' on every cut' : ''}` });
  if (look.sounds?.length) out.push({ part: 'sounds', text: look.sounds.map((s) => ROLE_LABEL[s.role]).join(', ') });
  if (look.audio) out.push({ part: 'audio', text: `${look.audio.loudness === 'off' ? 'Loudness off' : `${look.audio.loudness} LUFS`}${look.audio.enhance ? `, clean-up ${strengthLabel(look.audio)}` : ''}` });
  if (look.voice) out.push({ part: 'voice', text: [look.voice.eq ? EQ_PRESETS[look.voice.eq].label : '', look.voice.gate !== undefined ? 'noise gate' : ''].filter(Boolean).join(', ') });
  if (look.picture) out.push({ part: 'picture', text: 'Colour correction on every camera' });
  if (look.exportPreset) out.push({ part: 'exportPreset', text: PRESET_LABEL[look.exportPreset] });
  return out;
}

/** The same look with only the parts named. */
export function pickParts(look: TemplateLook, parts: ReadonlySet<TemplatePart>): TemplateLook {
  const out: TemplateLook = { v: 1 };
  for (const p of TEMPLATE_PARTS) if (parts.has(p) && look[p] !== undefined) (out as unknown as Record<string, unknown>)[p] = look[p];
  return out;
}

const mostCommon = <T>(list: T[], key: (t: T) => string): T | undefined => {
  const n = new Map<string, number>();
  for (const x of list) n.set(key(x), (n.get(key(x)) ?? 0) + 1);
  let best: T | undefined; let top = 0;
  for (const x of list) { const c = n.get(key(x)) ?? 0; if (c > top) { top = c; best = x; } }
  return best;
};

/** The layout rule an edit's own-take layouts amount to: several focused shots read as Follow the speaker. */
function layoutRule(doc: EditDoc): TemplateLayout | undefined {
  const own = doc.layouts.filter((l) => l.at < SOURCE_STRIDE);
  const focused = own.filter((l) => l.focus && (l.kind === 'solo' || l.kind === 'speaker' || l.kind === 'pip'));
  if (focused.length >= 2) return { rule: 'follow', style: (mostCommon(focused, (l) => l.kind)?.kind ?? 'solo') as FollowStyle };
  const kinds = new Set(own.map((l) => l.kind));
  return kinds.size === 1 ? { rule: 'all', kind: own[0].kind } : undefined;
}

/** Each title look the edit uses once (its first), as a placement with its style; the words are left behind except on the end card. */
function titlesOf(doc: EditDoc): TemplateTitle[] {
  const out: TemplateTitle[] = [];
  for (const o of doc.overlays) {
    if (!isTitle(o.layer)) continue;
    const look = titleLookOf(o.layer);
    if (!(TEMPLATE_TITLE_LOOKS as readonly string[]).includes(look) || out.some((t) => t.look === look)) continue;
    const p = o.layer.props;
    const full = o.layer.x <= 1 && o.layer.y <= 1 && o.layer.w >= 98 && o.layer.h >= 98;
    const t: TemplateTitle = {
      look: look as TemplateTitleLook, sec: round3(Math.max(0.5, o.end - o.start)),
      style: String(p.style ?? 'brand') as TitleStyle, font: String(p.font ?? '@heading'), color: String(p.color ?? '@text'),
      accent: String(p.accent ?? '@accent'), background: String(p.background ?? '@background'), size: Number(p.size ?? 1), logo: p.logo === true,
      ...(full ? {} : { box: { x: o.layer.x, y: o.layer.y, w: o.layer.w, h: o.layer.h, on: doc.format } }),
      ...(o.enter ? { enter: o.enter } : {}), ...(o.exit ? { exit: o.exit } : {}),
    };
    if (look === 'end') t.words = { title: String(p.title ?? ''), subtitle: String(p.subtitle ?? ''), text: String(p.text ?? '') };
    out.push(t);
  }
  return out;
}

/** Music and sounds by role: a long music sound under most of the edit is the bed, one at the very start the intro, one ending at the end the outro. */
function soundsOf(doc: EditDoc): TemplateSound[] {
  const total = totalLength(doc);
  const usable = doc.sounds.filter((s) => s.src !== TAKE_SOUND && s.kind !== 'voice');
  const out: TemplateSound[] = [];
  const take = (role: SoundRole, s: EditDoc['sounds'][number] | undefined) => {
    if (!s || out.some((o) => o.src === s.src && o.start === s.start)) return;
    const volume = s.volume === 0 && s.unmuteTo !== undefined ? s.unmuteTo : s.volume;
    out.push({ role, src: s.src, name: s.name, start: s.start, end: s.end, volume, ...(s.fadeIn ? { fadeIn: s.fadeIn } : {}), ...(s.fadeOut ? { fadeOut: s.fadeOut } : {}), ...(s.duck !== undefined ? { duck: s.duck } : {}) });
  };
  const len = (s: EditDoc['sounds'][number]) => s.end - s.start;
  take('bed', usable.find((s) => (s.kind ?? 'music') === 'music' && total > 0 && len(s) >= total * 0.6));
  const rest = usable.filter((s) => !out.some((o) => o.src === s.src && o.start === s.start));
  take('intro', rest.find((s) => s.at < 0.5));
  take('outro', rest.find((s) => total > 0 && Math.abs(s.at + len(s) - total) < 1 && s.at >= 0.5));
  return out;
}

/** The colour of the first camera that has any (framing, crop and rotation stay with that camera). */
function pictureOf(doc: EditDoc): Picture | undefined {
  for (const p of Object.values(doc.people)) {
    const cam = p.camera;
    if (!cam) continue;
    const out: Picture = {};
    for (const k of COLOR_KEYS) if (typeof cam[k] === 'number' && cam[k] !== 0) out[k] = cam[k];
    if (cam.wb) out.wb = cam.wb;
    if (Object.keys(out).length) return out;
  }
  return undefined;
}

/** The transition look an edit uses, and whether it is on (nearly) every cut. */
function transitionsOf(doc: EditDoc): TemplateLook['transitions'] {
  const list = doc.transitions ?? [];
  const look = doc.transitionDefault ?? (list.length ? { kind: mostCommon(list, (t) => t.kind)!.kind, dur: list[0].dur } : undefined);
  if (!look) return undefined;
  const joins = joinsOf(doc).length;
  return { look, all: joins > 0 && list.length >= Math.ceil(joins / 2) };
}

/**
 * The look of an edit as a template: nothing that names a moment, a word or a person of the take
 * (no clips, cuts, transcript words, caption fixes, markers, person ids, added sources or overlays
 * other than titles).
 */
export function extractTemplate(doc: EditDoc): TemplateLook {
  const out: TemplateLook = { v: 1, canvas: doc.format };
  const layout = layoutRule(doc);
  if (layout) out.layout = layout;
  out.captions = { on: doc.captions?.on === true, style: doc.captions?.style || 'clean', ...(doc.captions?.look ? { look: doc.captions.look } : {}) };
  const titles = titlesOf(doc);
  if (titles.length) out.titles = titles;
  const transitions = transitionsOf(doc);
  if (transitions) out.transitions = transitions;
  const sounds = soundsOf(doc);
  if (sounds.length) out.sounds = sounds;
  out.audio = { ...doc.audio };
  const voice = mostCommon(Object.values(doc.people).filter((p) => p.voice), (p) => JSON.stringify(p.voice))?.voice;
  if (voice) out.voice = { ...voice };
  const picture = pictureOf(doc);
  if (picture) out.picture = picture;
  if (doc.exportPreset) out.exportPreset = doc.exportPreset;
  return out;
}

/** The style props a template title carries onto a title layer (never its words, person or timing). */
export function titleStyle(t: TemplateTitle): Record<(typeof STYLE_PROPS)[number], string | number | boolean> {
  return { style: t.style, font: t.font, color: t.color, accent: t.accent, background: t.background, size: t.size, logo: t.logo };
}
export { STYLE_PROPS as TITLE_STYLE_PROPS };

/** The default seconds a template title of this look is shown. */
export const defaultTitleSec = (look: TemplateTitleLook): number => TITLE_TEMPLATES.find((t) => t.look === look)?.sec ?? 4;
