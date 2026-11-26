/**
 * Everything but the cut that differs between two edits, as plain-language
 * change items ("Added music “Intro bed”", "Clean sound turned on", "Ana's
 * camera colour changed"), for the version Compare view. Items that sit at a
 * moment of the take carry it (`at`, SOURCE seconds) so a click can put the
 * playhead there; an added sound without an anchor carries `edited` (EDITED
 * seconds in the later edit).
 * Pure; checked by lib/edit/__checks__/version-compare.check.mjs.
 */

import { presetById } from './captionLook';
import type { EditDoc, EditOverlay, EditPerson, EditSound, LayoutKind } from './doc';
import type { Picture } from './picture';

export type ChangeGroup = 'media' | 'titles' | 'captions' | 'sound' | 'colour' | 'layout';
export interface ChangeItem { key: string; group: ChangeGroup; text: string; at?: number; edited?: number }
/** Names for messages: a person by participant id, an added source by recording id. */
export interface Names { person: (id: string) => string; source: (id: string) => string }

/** JSON with keys in order, so two equal settings saved in another key order still compare equal. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as Record<string, unknown>).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}
const same = (a: unknown, b: unknown) => stable(a) === stable(b);
const pct = (v: number | undefined) => `${Math.round((v ?? 1) * 100)}%`;
const quoted = (s: string) => `“${s}”`;

/** The items of two lists by id: only in `a`, only in `b`, in both but different. */
function byId<T extends { id: string }>(a: ReadonlyArray<T>, b: ReadonlyArray<T>): { gone: T[]; came: T[]; changed: Array<[T, T]> } {
  const inB = new Map(b.map((x) => [x.id, x]));
  const inA = new Set(a.map((x) => x.id));
  const changed: Array<[T, T]> = [];
  for (const x of a) { const y = inB.get(x.id); if (y && !same(x, y)) changed.push([x, y]); }
  return { gone: a.filter((x) => !inB.has(x.id)), came: b.filter((x) => !inA.has(x.id)), changed };
}

const isTitleLayer = (o: EditOverlay) => o.layer.type === 'widget' && o.layer.props.kind === 'title';
const titleText = (o: EditOverlay) => String(o.layer.props.title ?? o.layer.props.text ?? '').trim() || 'Untitled';
const layerName = (o: EditOverlay) => (isTitleLayer(o) ? `title ${quoted(titleText(o))}` : o.layer.name ? quoted(o.layer.name) : `${o.layer.type} layer`);

function mediaChanges(a: EditDoc, b: EditDoc, names: Names): ChangeItem[] {
  const out: ChangeItem[] = [];
  const s = byId(a.sources ?? [], b.sources ?? []);
  for (const x of s.came) out.push({ key: `src+${x.id}`, group: 'media', text: `Added ${quoted(names.source(x.id))}`, at: x.at });
  for (const x of s.gone) out.push({ key: `src-${x.id}`, group: 'media', text: `Took out ${quoted(names.source(x.id))}` });
  const o = byId(a.overlays.filter((x) => !isTitleLayer(x)), b.overlays.filter((x) => !isTitleLayer(x)));
  for (const x of o.came) out.push({ key: `ov+${x.id}`, group: 'media', text: `Added ${layerName(x)}`, at: x.start });
  for (const x of o.gone) out.push({ key: `ov-${x.id}`, group: 'media', text: `Took out ${layerName(x)}`, at: x.start });
  for (const [, y] of o.changed) out.push({ key: `ov~${y.id}`, group: 'media', text: `${layerName(y).replace(/^./, (c) => c.toUpperCase())} moved or restyled`, at: y.start });
  return out;
}

function titleChanges(a: EditDoc, b: EditDoc): ChangeItem[] {
  const out: ChangeItem[] = [];
  const t = byId(a.overlays.filter(isTitleLayer), b.overlays.filter(isTitleLayer));
  for (const x of t.came) out.push({ key: `ti+${x.id}`, group: 'titles', text: `Added title ${quoted(titleText(x))}`, at: x.start });
  for (const x of t.gone) out.push({ key: `ti-${x.id}`, group: 'titles', text: `Took out title ${quoted(titleText(x))}`, at: x.start });
  for (const [x, y] of t.changed) {
    const text = titleText(x) !== titleText(y) ? `Title ${quoted(titleText(x))} now reads ${quoted(titleText(y))}` : `Title ${quoted(titleText(y))} moved or restyled`;
    out.push({ key: `ti~${y.id}`, group: 'titles', text, at: y.start });
  }
  return out;
}

const styleName = (id: string) => (id === 'custom' ? 'a custom style' : presetById(id === 'default' ? 'clean' : id)?.name ?? id);

function captionChanges(a: EditDoc, b: EditDoc): ChangeItem[] {
  const out: ChangeItem[] = [];
  const ca = a.captions;
  const cb = b.captions;
  if (ca.on !== cb.on) out.push({ key: 'cap-on', group: 'captions', text: cb.on ? 'Captions turned on' : 'Captions turned off' });
  if (ca.style !== cb.style) out.push({ key: 'cap-style', group: 'captions', text: `Caption style: ${styleName(ca.style)} to ${styleName(cb.style)}` });
  else if (!same(ca.look, cb.look)) out.push({ key: 'cap-look', group: 'captions', text: 'Caption look adjusted (font, colour or place)' });
  if (!same([ca.splits, ca.joins, ca.lineBreaks], [cb.splits, cb.joins, cb.lineBreaks])) out.push({ key: 'cap-breaks', group: 'captions', text: 'Caption line breaks changed' });
  if (!same(ca.hidden, cb.hidden)) out.push({ key: 'cap-hidden', group: 'captions', text: 'Different words hidden from captions' });
  return out;
}

const cleanAmount = (au: EditDoc['audio']) => au.enhanceAmount ?? (au.enhanceLevel === 'strong' ? 80 : 40);
const LOUDNESS: Record<EditDoc['audio']['loudness'], string> = { off: 'off', '-14': '-14 LUFS', '-16': '-16 LUFS' };

function soundItem(s: EditSound, key: string, text: string, after: boolean): ChangeItem {
  return { key, group: 'sound', text, ...(typeof s.anchor === 'number' ? { at: s.anchor } : after ? { edited: s.at } : {}) };
}

function addedSoundChanges(a: EditDoc, b: EditDoc): ChangeItem[] {
  const out: ChangeItem[] = [];
  const kind = (s: EditSound) => (s.kind === 'voice' ? 'voiceover' : s.kind === 'effect' ? 'sound effect' : s.src === 'take' ? 'detached sound' : 'music');
  const s = byId(a.sounds, b.sounds);
  for (const x of s.came) out.push(soundItem(x, `snd+${x.id}`, `Added ${kind(x)} ${quoted(x.name)}`, true));
  for (const x of s.gone) out.push(soundItem(x, `snd-${x.id}`, `Took out ${kind(x)} ${quoted(x.name)}`, false));
  for (const [x, y] of s.changed) {
    const text = x.volume !== y.volume ? `${quoted(y.name)} ${y.volume > x.volume ? 'louder' : 'quieter'} (${pct(x.volume)} to ${pct(y.volume)})` : `${quoted(y.name)} moved, trimmed or faded differently`;
    out.push(soundItem(y, `snd~${y.id}`, text, true));
  }
  return out;
}

function mixChanges(a: EditDoc, b: EditDoc): ChangeItem[] {
  const out: ChangeItem[] = [];
  const x = a.audio;
  const y = b.audio;
  if (Boolean(x.enhance) !== Boolean(y.enhance)) out.push({ key: 'clean', group: 'sound', text: y.enhance ? 'Clean sound turned on' : 'Clean sound turned off' });
  else if (y.enhance && cleanAmount(x) !== cleanAmount(y)) out.push({ key: 'clean-amt', group: 'sound', text: `Clean sound strength ${cleanAmount(x)}% to ${cleanAmount(y)}%` });
  if (x.loudness !== y.loudness) out.push({ key: 'loud', group: 'sound', text: `Loudness levelling ${LOUDNESS[x.loudness]} to ${LOUDNESS[y.loudness]}` });
  if (x.duckDb !== y.duckDb) out.push({ key: 'duck', group: 'sound', text: 'Music ducking under speech changed' });
  return [...out, ...addedSoundChanges(a, b)];
}

/** Sound settings of one person: level, mute, studio sound (voice treatment), mix. */
function personSound(id: string, name: string, x: EditPerson, y: EditPerson): ChangeItem[] {
  const out: ChangeItem[] = [];
  if (Boolean(x.muted) !== Boolean(y.muted)) out.push({ key: `mute-${id}`, group: 'sound', text: `${name} ${y.muted ? 'muted' : 'unmuted'}` });
  if ((x.volume ?? 1) !== (y.volume ?? 1)) out.push({ key: `vol-${id}`, group: 'sound', text: `${name} ${(y.volume ?? 1) > (x.volume ?? 1) ? 'louder' : 'quieter'} (${pct(x.volume)} to ${pct(y.volume)})` });
  if (!same(x.voice, y.voice)) out.push({ key: `voice-${id}`, group: 'sound', text: `${name}: studio sound changed (voice EQ, gate, repair or clean-up)` });
  if (!same(x.mix, y.mix)) out.push({ key: `mix-${id}`, group: 'sound', text: `${name}: pan, EQ or compressor changed` });
  return out;
}

const COLOUR_KEYS: Array<keyof Picture> = ['exposure', 'brightness', 'contrast', 'saturation', 'temperature', 'tint', 'wb', 'look', 'grade', 'effects'];
const FRAMING_KEYS: Array<keyof Picture> = ['rotate', 'flipH', 'flipV', 'crop', 'zoom', 'fx', 'fy', 'steady', 'follow'];
const pick = (p: Picture | undefined, keys: Array<keyof Picture>) => keys.map((k) => p?.[k]);

/** Colour grade, framing and background of one person's camera and screen. */
function personPicture(id: string, name: string, x: EditPerson, y: EditPerson): ChangeItem[] {
  const out: ChangeItem[] = [];
  for (const which of ['camera', 'screen'] as const) {
    const label = which === 'camera' ? 'camera' : 'shared screen';
    if (!same(pick(x[which], COLOUR_KEYS), pick(y[which], COLOUR_KEYS))) out.push({ key: `col-${which}-${id}`, group: 'colour', text: `${name}'s ${label} colour grade changed` });
    if (!same(pick(x[which], FRAMING_KEYS), pick(y[which], FRAMING_KEYS))) out.push({ key: `frame-${which}-${id}`, group: 'layout', text: `${name}'s ${label} framing changed` });
    if (!same(x[which]?.bg, y[which]?.bg)) out.push({ key: `bg-${which}-${id}`, group: 'colour', text: `${name}'s background ${y[which]?.bg ? 'replaced' : 'back to the real one'}` });
  }
  if (!same(x.bySource, y.bySource)) out.push({ key: `bysrc-${id}`, group: 'colour', text: `${name}'s picture in added sources changed` });
  if (Boolean(x.hidden) !== Boolean(y.hidden)) out.push({ key: `hide-${id}`, group: 'layout', text: `${name} ${y.hidden ? 'hidden' : 'shown again'}` });
  if (!same(x.tileKeys, y.tileKeys)) out.push({ key: `tkeys-${id}`, group: 'layout', text: `${name}'s tile animation changed` });
  return out;
}

function peopleChanges(a: EditDoc, b: EditDoc, names: Names): ChangeItem[] {
  const ids = [...new Set([...Object.keys(a.people), ...Object.keys(b.people)])];
  return ids.flatMap((id) => {
    const x = a.people[id] ?? {};
    const y = b.people[id] ?? {};
    if (same(x, y)) return [];
    const name = names.person(id);
    return [...personSound(id, name, x, y), ...personPicture(id, name, x, y)];
  });
}

const LAYOUT: Record<LayoutKind, string> = { grid: 'Grid', speaker: 'Speaker', solo: 'Solo', split: 'Split', pip: 'Picture in picture', screen: 'Screen' };

function layoutChanges(a: EditDoc, b: EditDoc): ChangeItem[] {
  const out: ChangeItem[] = [];
  if (a.format !== b.format) out.push({ key: 'format', group: 'layout', text: `Shape: ${a.format} to ${b.format}` });
  const l = byId(a.layouts, b.layouts);
  for (const x of l.came) out.push({ key: `lay+${x.id}`, group: 'layout', text: `Layout switches to ${LAYOUT[x.kind]}`, at: x.at });
  for (const x of l.gone) out.push({ key: `lay-${x.id}`, group: 'layout', text: `Took out a switch to ${LAYOUT[x.kind]}`, at: x.at });
  for (const [x, y] of l.changed) out.push({ key: `lay~${y.id}`, group: 'layout', text: x.kind !== y.kind ? `Layout ${LAYOUT[x.kind]} to ${LAYOUT[y.kind]}` : `${LAYOUT[y.kind]} layout moved or refocused`, at: y.at });
  const ang = byId(a.angles ?? [], b.angles ?? []);
  if (ang.came.length + ang.gone.length + ang.changed.length) out.push({ key: 'angles', group: 'layout', text: 'Camera switches changed', at: [...ang.came, ...ang.changed.map(([, y]) => y)][0]?.at });
  const z = byId(a.zooms ?? [], b.zooms ?? []);
  for (const x of z.came) out.push({ key: `zoom+${x.id}`, group: 'layout', text: 'Added a punch-in', at: x.start });
  for (const x of z.gone) out.push({ key: `zoom-${x.id}`, group: 'layout', text: 'Took out a punch-in', at: x.start });
  if (!same(a.transitions ?? [], b.transitions ?? [])) out.push({ key: 'trans', group: 'layout', text: 'Transitions at cuts changed' });
  return out;
}

/** Every change other than the cut, grouped: added media, titles, captions, sound, colour, layout. */
export function settingChanges(before: EditDoc, after: EditDoc, names: Names): ChangeItem[] {
  return [
    ...mediaChanges(before, after, names), ...titleChanges(before, after), ...captionChanges(before, after),
    ...mixChanges(before, after), ...peopleChanges(before, after, names).filter((c) => c.group === 'sound'),
    ...peopleChanges(before, after, names).filter((c) => c.group !== 'sound'), ...layoutChanges(before, after),
  ].sort((x, y) => GROUP_ORDER.indexOf(x.group) - GROUP_ORDER.indexOf(y.group));
}

export const GROUP_ORDER: ChangeGroup[] = ['media', 'titles', 'captions', 'sound', 'colour', 'layout'];
export const GROUP_LABEL: Record<ChangeGroup, string> = { media: 'Added media', titles: 'Titles', captions: 'Captions', sound: 'Sound', colour: 'Colour', layout: 'Layout and scenes' };
