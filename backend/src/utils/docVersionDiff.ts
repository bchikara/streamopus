/**
 * What changed between two versions of a setup, a post or a webinar page,
 * in a few plain phrases ("3 scenes changed", "Lower third text"). Google
 * Docs names who changed what; here the change itself is named, because a
 * setup or a post is a set of decisions, not running text. Pure; checked by
 * __checks__/doc-versions.check.ts. Edits have their own (editVersionDiff).
 */

export type VersionKind = 'setup' | 'post' | 'webinar-page';

interface LayerLike { id: string; name?: string; type?: string; props?: Record<string, unknown>; [k: string]: unknown }
interface SceneLike { id: string; name?: string; layers?: LayerLike[]; [k: string]: unknown }
export interface SetupSnapshot { name: string; quality: string; brandId: string | null; scenes: SceneLike[] }
export interface PostSnapshot { fields: Record<string, unknown>; scheduledAt: string | null }
export interface WebinarPageSnapshot { slug: string | null; brandId: string | null; page: Record<string, unknown> }

const MAX_PHRASES = 5;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const TEXT_KEYS = ['text', 'title', 'subtitle', 'name', 'label', 'message', 'items'];

/** Layers of two versions of one scene whose words differ, named as the person sees them ("Lower third text"). */
function textChanges(a: SceneLike, b: SceneLike): string[] {
  const before = new Map((a.layers ?? []).map((l) => [l.id, l]));
  const out: string[] = [];
  for (const l of b.layers ?? []) {
    const old = before.get(l.id);
    if (!old || !TEXT_KEYS.some((k) => !same(old.props?.[k], l.props?.[k]))) continue;
    out.push(`${(l.name || l.type || 'Layer').trim()} text`);
  }
  return out;
}

export function setupDiff(prev: SetupSnapshot | null, next: SetupSnapshot): string[] {
  if (!prev) return [count(next.scenes.length, 'scene')];
  const out: string[] = [];
  const before = new Map(prev.scenes.map((s) => [s.id, s]));
  const after = new Set(next.scenes.map((s) => s.id));
  const added = next.scenes.filter((s) => !before.has(s.id)).length;
  const removed = prev.scenes.filter((s) => !after.has(s.id)).length;
  const changed = next.scenes.filter((s) => before.has(s.id) && !same(before.get(s.id), s));
  if (changed.length) out.push(`${count(changed.length, 'scene')} changed`);
  if (added) out.push(`${count(added, 'scene')} added`);
  if (removed) out.push(`${count(removed, 'scene')} removed`);
  if (!added && !removed && !changed.length && !same(prev.scenes.map((s) => s.id), next.scenes.map((s) => s.id))) out.push('Scenes reordered');
  const texts = [...new Set(changed.flatMap((s) => textChanges(before.get(s.id) as SceneLike, s)))];
  out.push(...texts.slice(0, 2));
  if (prev.name !== next.name) out.push(`Renamed to ${next.name}`);
  if (prev.brandId !== next.brandId) out.push('Brand kit changed');
  if (prev.quality !== next.quality) out.push(`Quality ${next.quality}`);
  return out.slice(0, MAX_PHRASES);
}

const FIELD_LABEL: Record<string, string> = {
  title: 'Title', description: 'Description', caption: 'Caption', text: 'Text', commentary: 'Text', tags: 'Tags', hashtags: 'Hashtags',
  privacy: 'Privacy', privacyLevel: 'Privacy', madeForKids: 'Made for kids', thread: 'Thread', shareToFeed: 'Where it shows', kind: 'Post type',
};
const joinWords = (words: string[]): string => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1].toLowerCase()}`);

export function postDiff(prev: PostSnapshot | null, next: PostSnapshot): string[] {
  if (!prev) return ['As first scheduled'];
  const keys = [...new Set([...Object.keys(prev.fields), ...Object.keys(next.fields)])].filter((k) => !same(prev.fields[k], next.fields[k]));
  const labels = [...new Set(keys.map((k) => FIELD_LABEL[k] ?? 'Settings'))];
  const out = labels.length ? [`${joinWords(labels)} changed`] : [];
  if (prev.scheduledAt !== next.scheduledAt) out.push(next.scheduledAt ? 'Time changed' : 'Set to go out now');
  return out;
}

const listLength = (page: Record<string, unknown>, key: string): number => (Array.isArray(page[key]) ? (page[key] as unknown[]).length : 0);

export function webinarPageDiff(prev: WebinarPageSnapshot | null, next: WebinarPageSnapshot): string[] {
  if (!prev) return ['Registration page'];
  const out: string[] = [];
  if (prev.slug !== next.slug) out.push(next.slug ? `Address /register/${next.slug}` : 'Custom address removed');
  if (prev.brandId !== next.brandId) out.push('Brand kit changed');
  const a = prev.page;
  const b = next.page;
  if (!same(a.theme, b.theme)) out.push(`${b.theme === 'brand' ? 'Brand' : 'Light'} theme`);
  if (!same(a.cover, b.cover)) out.push('Cover changed');
  for (const [key, one] of [['speakers', 'speaker'], ['agenda', 'agenda item']] as const) {
    const d = listLength(b, key) - listLength(a, key);
    if (d) out.push(`${count(Math.abs(d), one)} ${d > 0 ? 'added' : 'removed'}`);
    else if (!same(a[key], b[key])) out.push(`${one === 'speaker' ? 'Speakers' : 'Agenda'} edited`);
  }
  if (!same(a.thankYou, b.thankYou) || !same(a.redirect, b.redirect)) out.push('Thank-you page changed');
  const known = ['theme', 'cover', 'speakers', 'agenda', 'thankYou', 'redirect'];
  if (!out.length && Object.keys({ ...a, ...b }).some((k) => !known.includes(k) && !same(a[k], b[k]))) out.push('Page details changed');
  return out.slice(0, MAX_PHRASES);
}

export function describeChange(kind: VersionKind, prev: unknown, next: unknown): string[] {
  if (kind === 'setup') return setupDiff(prev as SetupSnapshot | null, next as SetupSnapshot);
  if (kind === 'post') return postDiff(prev as PostSnapshot | null, next as PostSnapshot);
  return webinarPageDiff(prev as WebinarPageSnapshot | null, next as WebinarPageSnapshot);
}
