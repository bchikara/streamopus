import { editedDuration, type EditDoc } from './editSchema';

/**
 * What an edit version changed from the version before it, in a few plain
 * phrases ("2 cuts more, captions on"), stored with the version so the list
 * says it without loading documents (collab-versions). The editor's preview
 * of "what restoring would change" stays frontend lib/edit/versionDiff.ts.
 * Pure; checked by __checks__/doc-versions.check.ts.
 */

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

function moreOrFewer(d: number, one: string): string | null {
  return d ? `${count(Math.abs(d), one)} ${d > 0 ? 'more' : 'fewer'}` : null;
}

function seconds(s: number): string {
  const r = Math.round(Math.abs(s));
  return r >= 60 ? `${Math.floor(r / 60)} min ${r % 60} s` : `${r} s`;
}

export function editDiff(prev: EditDoc | null, next: EditDoc): string[] {
  if (!prev) return [`${count(next.clips.length, 'clip')}, ${seconds(editedDuration(next))}`];
  const out: string[] = [];
  const len = editedDuration(next) - editedDuration(prev);
  if (Math.abs(len) >= 0.5) out.push(`${seconds(len)} ${len > 0 ? 'longer' : 'shorter'}`);
  const cuts = moreOrFewer(next.clips.length - prev.clips.length, 'cut');
  if (cuts) out.push(cuts);
  else if (!same(next.clips, prev.clips)) out.push('Cuts moved');
  if (next.format !== prev.format) out.push(`${next.format[0].toUpperCase()}${next.format.slice(1)}`);
  if (Boolean(next.captions?.on) !== Boolean(prev.captions?.on)) out.push(next.captions?.on ? 'Captions on' : 'Captions off');
  else if (!same(next.captions, prev.captions)) out.push('Captions changed');
  for (const [key, one] of [['overlays', 'layer'], ['sounds', 'sound'], ['layouts', 'layout change']] as const) {
    const d = moreOrFewer((next[key]?.length ?? 0) - (prev[key]?.length ?? 0), one);
    if (d) out.push(d);
    else if (!same(next[key], prev[key])) out.push(`${one[0].toUpperCase()}${one.slice(1)}s changed`);
  }
  if (!out.length && !same(next, prev)) out.push('Settings changed');
  return out.slice(0, 5);
}
