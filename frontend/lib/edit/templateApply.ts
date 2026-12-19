/**
 * Applying an edit template (templates.ts) to an edit: one pure function, so the editor commits the
 * result as ONE undo step, and the panel shows the same list of changes before anything happens.
 *
 * The rule (Descript layouts keep footage and text; users of CapCut and Canva complain about
 * templates that replace their work): a template only sets the look and adds what is missing. It
 * never removes or moves a clip, never touches a word, a caption fix, a marker or a hidden word,
 * never deletes or retimes a title, layer or sound the person added. Existing titles of a look the
 * template has take its style (colours, font, box style), never its words. Placements are relative
 * to the edit it lands on: the opening title at 0, each person's name when they first talk in what
 * is kept, a card at each kept chapter, the end card and outro ending at the end, a music bed as long
 * as the edit (or its file). Layout rules replace the layout of the edit's own take only (added
 * sources keep theirs), as Follow the speaker in the Layout panel does.
 * Checked by lib/edit/__checks__/templates.check.mjs.
 */

import { SOURCE_STRIDE, round3, totalLength, type EditDoc, type EditOverlay, type EditSound } from './doc';
import { CAPTION_PRESETS } from './captionLook';
import { followSpeaker, type Talk } from './follow';
import { newLayoutId, tidyLayouts } from './layouts';
import { withFormat } from './overlays';
import { MAX_SOUNDS, kindForLength, newSoundId } from './sounds';
import { addChapterCards, openingWords, placeTitle, roleFor, whenSpeaking } from './titleFill';
import { buildTitle, isTitle, lookOf, refitTitle, type TitleFill } from './titles';
import { applyToAll, setDefault } from './transitionOps';
import { COLOR_KEYS } from './picture';
import { strengthLabel } from './cleanSound';
import { PART_LABEL, TEMPLATE_PARTS, titleStyle, type TemplateLook, type TemplatePart, type TemplateSound, type TemplateTitle } from './templates';

/** What the editor knows about the take the template lands on (the edit's own take). */
export interface ApplyContext {
  /** The take's length, seconds. */ duration: number;
  people: ReadonlyArray<{ id: string; name: string; host?: boolean }>;
  /** Who talks when (SOURCE seconds), for names and Follow the speaker; empty when not known. */ talks: ReadonlyArray<Talk>;
  chapters: ReadonlyArray<{ at: number; label: string }>;
  take: string; show?: string;
}
export interface Change { part: TemplatePart; label: string; detail: string }
type Step = { doc: EditDoc; detail: string } | null;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function canvas(doc: EditDoc, look: TemplateLook): Step {
  if (!look.canvas || doc.format === look.canvas) return null;
  const words = { landscape: 'landscape 16:9', portrait: 'portrait 9:16', square: 'square 1:1' }[look.canvas];
  return { doc: withFormat(doc, look.canvas), detail: `Canvas becomes ${words}; what is on it is placed again for it.` };
}

function layout(doc: EditDoc, look: TemplateLook, ctx: ApplyContext): Step {
  const rule = look.layout;
  if (!rule) return null;
  const others = doc.layouts.filter((l) => l.at >= SOURCE_STRIDE);
  const replaced = doc.layouts.length - others.length;
  const shape = (list: EditDoc['layouts']) => list.map((l) => [l.at, l.kind, l.focus ?? '']);
  if (rule.rule === 'all') {
    const layouts = tidyLayouts([{ id: newLayoutId(), at: 0, kind: rule.kind }, ...others]);
    if (same(shape(layouts), shape(doc.layouts))) return null;
    return { doc: { ...doc, layouts }, detail: `One layout for the whole take${replaced > 1 ? ` (replaces ${replaced} layout changes)` : ''}.` };
  }
  const made = followSpeaker(ctx.talks, ctx.duration, { style: rule.style });
  const layouts = made && tidyLayouts([...made.layouts, ...others]);
  if (!made || !layouts || same(shape(layouts), shape(doc.layouts))) return null;
  return { doc: { ...doc, layouts }, detail: `Follows whoever is talking: ${made.layouts.length} shots${replaced > 1 ? `, replacing ${replaced} layout changes` : ''}.` };
}

function captions(doc: EditDoc, look: TemplateLook): Step {
  const c = look.captions;
  if (!c) return null;
  // Fixes, splits, joins, line breaks and hidden words are the person's work on the words: kept.
  const next = { ...doc.captions, on: c.on, style: c.style, ...(c.look ? { look: c.look } : {}) };
  if (!c.look) delete next.look;
  if (same(next, doc.captions)) return null;
  const name = CAPTION_PRESETS.find((p) => p.id === c.style)?.name ?? 'the template\'s style';
  return { doc: { ...doc, captions: next }, detail: c.on ? `Captions on, in ${name}. Your word fixes stay.` : 'Captions off. Your word fixes stay.' };
}

/** A title layer in a template's style (and its box, re-placed for this canvas). */
function styled(layer: EditOverlay['layer'], t: TemplateTitle, format: EditDoc['format']): EditOverlay['layer'] {
  let out: EditOverlay['layer'] = { ...layer, props: { ...layer.props, ...titleStyle(t) } };
  if (t.box) out = refitTitle({ ...out, x: t.box.x, y: t.box.y, w: t.box.w, h: t.box.h }, t.box.on, format);
  return out;
}

/** Puts one template title on the edit at an EDITED time with its timing and motions. */
function put(doc: EditDoc, t: TemplateTitle, fill: TitleFill, edited: number, duration: number): EditDoc {
  const made = placeTitle(doc, styled(buildTitle(t.look, doc.format, fill), t, doc.format), edited, duration, t.sec);
  return { ...made.doc, overlays: made.doc.overlays.map((o) => (o.id === made.id ? { ...o, ...(t.enter ? { enter: t.enter } : {}), ...(t.exit ? { exit: t.exit } : {}) } : o)) };
}

function addMissing(doc: EditDoc, t: TemplateTitle, ctx: ApplyContext, notes: string[]): EditDoc {
  const has = (pred: (o: EditOverlay) => boolean) => doc.overlays.some((o) => isTitle(o.layer) && lookOf(o.layer) === t.look && pred(o));
  if (t.look === 'opening' && !has(() => true)) { notes.push('an opening title'); return put(doc, t, openingWords(ctx.show, ctx.take), 0, ctx.duration); }
  if (t.look === 'end' && !has(() => true)) { notes.push('an end card'); return put(doc, t, t.words ?? {}, Math.max(0, round3(totalLength(doc) - t.sec)), ctx.duration); }
  if (t.look === 'lower') {
    let next = doc;
    for (const p of ctx.people) {
      if (next.overlays.some((o) => isTitle(o.layer) && lookOf(o.layer) === 'lower' && o.layer.props.person === p.id)) continue;
      if (!ctx.talks.some((x) => x.person === p.id)) continue;
      const at = whenSpeaking(next, ctx.talks, p.id, 0);
      next = put(next, t, { title: p.name, subtitle: roleFor(next, p.id) ?? (p.host ? 'Host' : 'Guest'), person: p.id }, at, ctx.duration);
      notes.push(`${p.name}'s name`);
    }
    return next;
  }
  if (t.look === 'chapter' && ctx.chapters.length) {
    const before = new Set(doc.overlays.map((o) => o.id));
    const made = addChapterCards(doc, ctx.chapters, ctx.duration);
    if (made.added) notes.push(`${made.added} chapter card${made.added === 1 ? '' : 's'}`);
    // The new cards take the template's style and timing; the person's own cards were left alone above.
    return { ...made.doc, overlays: made.doc.overlays.map((o) => (before.has(o.id) ? o : { ...o, layer: styled(o.layer, t, doc.format), ...(t.enter ? { enter: t.enter } : {}), ...(t.exit ? { exit: t.exit } : {}) })) };
  }
  return doc;
}

function titles(doc: EditDoc, look: TemplateLook, ctx: ApplyContext): Step {
  if (!look.titles?.length) return null;
  let restyled = 0;
  // Existing titles of these looks take the style; their words, person, timing and place stay.
  let next: EditDoc = { ...doc, overlays: doc.overlays.map((o) => {
    if (!isTitle(o.layer)) return o;
    const t = look.titles?.find((x) => x.look === lookOf(o.layer));
    if (!t) return o;
    const props = { ...o.layer.props, ...titleStyle(t) };
    if (same(props, o.layer.props)) return o;
    restyled++;
    return { ...o, layer: { ...o.layer, props } };
  }) };
  const notes: string[] = [];
  for (const t of look.titles) next = addMissing(next, t, ctx, notes);
  if (notes.length === 0 && restyled === 0) return null;
  const parts = [notes.length ? `Adds ${notes.join(', ')}` : '', restyled ? `restyles ${restyled} title${restyled === 1 ? '' : 's'} you have (their words stay)` : ''].filter(Boolean);
  const text = parts.join('; ');
  return { doc: next, detail: `${text.charAt(0).toUpperCase()}${text.slice(1)}.` };
}

function transitions(doc: EditDoc, look: TemplateLook): Step {
  const t = look.transitions;
  if (!t) return null;
  let next = setDefault(doc, t.look) ?? doc;
  if (t.all) next = applyToAll(next, t.look) ?? next;
  if (same([next.transitions, next.transitionDefault], [doc.transitions, doc.transitionDefault])) return null;
  const cuts = next.transitions?.length ?? 0;
  return { doc: next, detail: t.all && cuts ? `On all ${cuts} cut${cuts === 1 ? '' : 's'}, and new ones.` : 'Used for new transitions.' };
}

/** A template sound placed on this edit: the bed from the start for as long as the edit, the intro at 0, the outro ending at the end. */
function soundFor(s: TemplateSound, total: number): EditSound {
  const len = Math.max(0.05, Math.min(s.end - s.start, total));
  const at = s.role === 'outro' ? Math.max(0, round3(total - len)) : 0;
  return {
    id: newSoundId(), src: s.src, name: s.name, at, start: s.start, end: round3(s.start + len), volume: s.volume,
    kind: s.role === 'bed' ? 'music' : kindForLength(s.end - s.start),
    ...(s.fadeIn ? { fadeIn: Math.min(s.fadeIn, len / 2) } : {}), ...(s.fadeOut ? { fadeOut: Math.min(s.fadeOut, len / 2) } : {}), ...(s.duck !== undefined ? { duck: s.duck } : {}),
  };
}

function sounds(doc: EditDoc, look: TemplateLook): Step {
  if (!look.sounds?.length) return null;
  const total = totalLength(doc);
  const added: EditSound[] = [];
  const names: string[] = [];
  const ROLE = { bed: 'a music bed', intro: 'an intro', outro: 'an outro' } as const;
  for (const s of look.sounds) {
    // The same file already on the edit (the person added it, or this template was applied before): left as it is.
    if (doc.sounds.some((x) => x.src === s.src) || doc.sounds.length + added.length >= MAX_SOUNDS || total <= 0) continue;
    added.push(soundFor(s, total));
    names.push(`${ROLE[s.role]}${s.name ? ` (${s.name})` : ''}`);
  }
  if (!added.length) return null;
  return { doc: { ...doc, sounds: [...doc.sounds, ...added] }, detail: `Adds ${names.join(', ')}.` };
}

function audio(doc: EditDoc, look: TemplateLook): Step {
  if (!look.audio) return null;
  const merged = { ...doc.audio, ...look.audio };
  // A template that names its strength the old way (light or strong) sets it: the edit's slider amount gives way.
  const { enhanceAmount: _amount, ...withoutAmount } = merged;
  const next = look.audio.enhanceAmount === undefined && look.audio.enhanceLevel ? withoutAmount : merged;
  if (same(next, doc.audio)) return null;
  return { doc: { ...doc, audio: next }, detail: `${next.loudness === 'off' ? 'Loudness matching off' : `Loudness ${next.loudness} LUFS`}${next.enhance ? `, sound clean-up ${strengthLabel(next)}` : ''}.` };
}

function voice(doc: EditDoc, look: TemplateLook, ctx: ApplyContext): Step {
  if (!look.voice || !ctx.people.length) return null;
  const people = { ...doc.people };
  let n = 0;
  for (const p of ctx.people) if (!same(people[p.id]?.voice, look.voice)) { people[p.id] = { ...people[p.id], voice: { ...look.voice } }; n++; }
  return n ? { doc: { ...doc, people }, detail: `On ${n === 1 ? 'one voice' : `${n} voices`}.` } : null;
}

function picture(doc: EditDoc, look: TemplateLook, ctx: ApplyContext): Step {
  if (!look.picture || !ctx.people.length) return null;
  const people = { ...doc.people };
  let n = 0;
  for (const p of ctx.people) {
    const cam = { ...people[p.id]?.camera };
    // Only the colour is replaced: this camera's framing, crop and rotation stay.
    for (const k of COLOR_KEYS) delete cam[k];
    delete cam.wb;
    const next = { ...cam, ...look.picture };
    if (same(next, people[p.id]?.camera)) continue;
    people[p.id] = { ...people[p.id], camera: next };
    n++;
  }
  return n ? { doc: { ...doc, people }, detail: `Colour on ${n === 1 ? 'one camera' : `${n} cameras`}; framing stays.` } : null;
}

function exportPreset(doc: EditDoc, look: TemplateLook): Step {
  if (!look.exportPreset || doc.exportPreset === look.exportPreset) return null;
  return { doc: { ...doc, exportPreset: look.exportPreset }, detail: 'The export sheet starts with it.' };
}

const STEPS: Record<TemplatePart, (doc: EditDoc, look: TemplateLook, ctx: ApplyContext) => Step> = {
  canvas, layout, captions, titles, transitions, sounds, audio, voice, picture, exportPreset,
};

/**
 * The edit with the template applied (only `parts` when given), and what changed, part by part.
 * Parts that would change nothing are not listed. The same call with the same input is the
 * preview, so what is shown is what is applied.
 */
export function applyTemplate(doc: EditDoc, look: TemplateLook, ctx: ApplyContext, parts?: ReadonlySet<TemplatePart>): { doc: EditDoc; changes: Change[] } {
  let next = doc;
  const changes: Change[] = [];
  for (const part of TEMPLATE_PARTS) {
    if (parts && !parts.has(part)) continue;
    const step = STEPS[part](next, look, ctx);
    if (!step) continue;
    next = step.doc;
    changes.push({ part, label: PART_LABEL[part], detail: step.detail });
  }
  return { doc: next, changes };
}

/** What applying would change, without keeping the result. */
export const planTemplate = (doc: EditDoc, look: TemplateLook, ctx: ApplyContext): Change[] => applyTemplate(doc, look, ctx).changes;

/** True when nothing of the person's own work changed: every clip, word fix, marker, added layer and sound is still there as it was. */
export function keepsWork(before: EditDoc, after: EditDoc): boolean {
  const ids = (list: Array<{ id: string }>) => list.map((x) => x.id);
  const keptOverlays = before.overlays.every((o) => {
    const now = after.overlays.find((x) => x.id === o.id);
    if (!now) return false;
    // Titles may be restyled and re-placed for a new canvas; their words, person and timing stay.
    const words = ['title', 'subtitle', 'text', 'person'] as const;
    return now.start === o.start && now.end === o.end && words.every((w) => now.layer.props[w] === o.layer.props[w]);
  });
  const keptSounds = before.sounds.every((s) => { const now = after.sounds.find((x) => x.id === s.id); return now && now.src === s.src && now.at === s.at && now.start === s.start && now.end === s.end && now.volume === s.volume; });
  const c = (d: EditDoc) => ({ splits: d.captions?.splits, joins: d.captions?.joins, lineBreaks: d.captions?.lineBreaks, hidden: d.captions?.hidden });
  return same(before.clips, after.clips) && same(ids(before.overlays), ids(after.overlays).filter((id) => before.overlays.some((o) => o.id === id)))
    && keptOverlays && keptSounds && same(c(before), c(after)) && same(before.markers, after.markers) && same(before.sources, after.sources) && same(before.zooms, after.zooms);
}
