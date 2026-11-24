/**
 * What a version would change, in plain words, before it is restored ("12
 * cuts fewer, captions off"): Google Docs and Figma show the version itself;
 * here the change is said, because an edit is a list of decisions and the
 * preview player stays on the current one. Pure; checked by
 * lib/edit/__checks__/versions.check.mjs.
 */

import { removedSections, spoken, totalLength, type EditDoc } from './doc';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
function more(n: number, one: string, many?: string): string | null {
  if (n === 0) return null;
  return `${plural(Math.abs(n), one, many)} ${n > 0 ? 'more' : 'fewer'}`;
}
const FORMAT: Record<EditDoc['format'], string> = { landscape: 'landscape', portrait: 'portrait', square: 'square' };

/**
 * How the version `v` differs from `now`, as short phrases, from the
 * version's side ("12 cuts fewer" means the version has 12 fewer cuts).
 * Empty when they are the same in everything it looks at.
 */
export function describeVersion(v: EditDoc, now: EditDoc, takeLength: number): string[] {
  const out: string[] = [];
  const len = totalLength(v) - totalLength(now);
  if (Math.abs(len) >= 0.05) out.push(`${spoken(Math.abs(len))} ${len > 0 ? 'longer' : 'shorter'}`);
  const cuts = more(removedSections(v, takeLength).length - removedSections(now, takeLength).length, 'cut');
  if (cuts) out.push(cuts);
  else if (JSON.stringify(v.clips.map((c) => [c.start, c.end])) !== JSON.stringify(now.clips.map((c) => [c.start, c.end]))) out.push('different cuts');
  if (v.format !== now.format) out.push(`${FORMAT[v.format]} instead of ${FORMAT[now.format]}`);
  if (v.captions.on !== now.captions.on) out.push(v.captions.on ? 'captions on' : 'captions off');
  for (const [list, one] of [[v.layouts.length - now.layouts.length, 'layout change'], [v.overlays.length - now.overlays.length, 'added layer'], [v.sounds.length - now.sounds.length, 'sound']] as const) {
    const said = more(list, one);
    if (said) out.push(said);
  }
  if (v.layouts.length === now.layouts.length && JSON.stringify(v.layouts) !== JSON.stringify(now.layouts)) out.push('different layouts');
  if (v.sounds.length === now.sounds.length && JSON.stringify(v.sounds) !== JSON.stringify(now.sounds)) out.push('sounds set differently');
  if (v.overlays.length === now.overlays.length && JSON.stringify(v.overlays) !== JSON.stringify(now.overlays)) out.push('added layers set differently');
  const tv = v.transitions ?? [];
  const tn = now.transitions ?? [];
  const tr = more(tv.length - tn.length, 'transition');
  if (tr) out.push(tr);
  else if (JSON.stringify(tv) !== JSON.stringify(tn)) out.push('transitions set differently');
  if (JSON.stringify(v.people) !== JSON.stringify(now.people)) out.push('people shown or heard differently');
  if (v.audio.loudness !== now.audio.loudness) out.push(v.audio.loudness === 'off' ? 'loudness not evened out' : `loudness ${v.audio.loudness} LUFS`);
  return out;
}

/** One line: "Same as now", or the differences joined. */
export function versionSummaryLine(v: EditDoc, now: EditDoc, takeLength: number): string {
  const d = describeVersion(v, now, takeLength);
  if (d.length === 0) return 'Same as now';
  const line = d.join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

const BIG_CLIPS = 5;
const BIG_LAYOUTS = 3;
const clipKeys = (doc: EditDoc) => new Set(doc.clips.map((c) => `${c.start}-${c.end}`));

/**
 * True when one step changed enough to keep a version before it (the editor
 * keeps one before "Remove all silences", "Follow the speaker" and the like):
 * five or more cuts made or undone at once, or three or more layout sections.
 */
export function isBigStep(before: EditDoc, after: EditDoc): boolean {
  const a = clipKeys(before);
  const b = clipKeys(after);
  let changed = 0;
  for (const k of a) if (!b.has(k)) changed++;
  for (const k of b) if (!a.has(k)) changed++;
  return changed >= BIG_CLIPS || Math.abs(before.layouts.length - after.layouts.length) >= BIG_LAYOUTS;
}
