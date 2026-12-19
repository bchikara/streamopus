import { LIMITS, cleanTags } from './metadataDraft';
import { xLength } from '../social/lxRules';

/**
 * The owner's edits to a draft (PATCH body), checked field by field. Only
 * the fields sent change; each one must be text within its platform's limit.
 * Returns a Mongo $set, or a plain message saying what is wrong.
 */

export type EditOutcome = { ok: true; set: Record<string, string | string[]> } | { ok: false; message: string };

interface TextRule { path: string; read: (b: Record<string, unknown>) => unknown; max: number; label: string; /** Counted as X counts (links 23, wide characters 2). */ weighted?: boolean }

const at = (b: Record<string, unknown>, ...keys: string[]): unknown => {
  let cur: unknown = b;
  for (const k of keys) {
    if (typeof cur !== 'object' || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
};

const TEXT_RULES: TextRule[] = [
  { path: 'chosenTitle', read: (b) => at(b, 'chosenTitle'), max: LIMITS.title, label: 'The title' },
  { path: 'description', read: (b) => at(b, 'description'), max: LIMITS.description, label: 'The description' },
  { path: 'platforms.youtube.title', read: (b) => at(b, 'platforms', 'youtube', 'title'), max: LIMITS.youtubeTitle, label: 'The YouTube title' },
  { path: 'platforms.youtube.description', read: (b) => at(b, 'platforms', 'youtube', 'description'), max: LIMITS.youtubeDescription, label: 'The YouTube description' },
  { path: 'platforms.tiktok.caption', read: (b) => at(b, 'platforms', 'tiktok', 'caption'), max: LIMITS.tiktokCaption, label: 'The TikTok caption' },
  { path: 'platforms.linkedin.post', read: (b) => at(b, 'platforms', 'linkedin', 'post'), max: LIMITS.linkedinPost, label: 'The LinkedIn post' },
  { path: 'platforms.instagram.caption', read: (b) => at(b, 'platforms', 'instagram', 'caption'), max: LIMITS.instagramCaption, label: 'The Instagram caption' },
  { path: 'platforms.x.post', read: (b) => at(b, 'platforms', 'x', 'post'), max: LIMITS.xPost, label: 'The X post', weighted: true },
  { path: 'platforms.facebook.title', read: (b) => at(b, 'platforms', 'facebook', 'title'), max: LIMITS.facebookTitle, label: 'The Facebook title' },
  { path: 'platforms.facebook.description', read: (b) => at(b, 'platforms', 'facebook', 'description'), max: LIMITS.facebookDescription, label: 'The Facebook description' },
];

function readTags(value: unknown, max: number): string[] | string | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((t) => typeof t === 'string')) return 'Tags should be a list of words.';
  const tags = cleanTags(value as string[]);
  const total = tags.reduce((n, t, i) => n + t.length + (i ? 1 : 0), 0);
  return total > max ? `Tags come to ${total} characters; YouTube allows ${max}.` : tags;
}

export function checkMetadataEdits(input: unknown): EditOutcome {
  if (typeof input !== 'object' || input === null) return { ok: false, message: 'Nothing to save.' };
  const body = input as Record<string, unknown>;
  const set: Record<string, string | string[]> = {};
  for (const rule of TEXT_RULES) {
    const v = rule.read(body);
    if (v === undefined) continue;
    if (typeof v !== 'string') return { ok: false, message: `${rule.label} should be text.` };
    const size = rule.weighted ? xLength(v) : v.length;
    if (size > rule.max) return { ok: false, message: `${rule.label} is ${size} characters; the limit is ${rule.max}.` };
    const tags = rule.path === 'platforms.instagram.caption' ? (v.match(/#[\p{L}\p{N}_]+/gu) ?? []).length : 0;
    if (tags > LIMITS.instagramHashtags) return { ok: false, message: `Instagram takes up to ${LIMITS.instagramHashtags} hashtags; this has ${tags}.` };
    set[rule.path] = rule.path.endsWith('itle') ? v.replace(/\s+/g, ' ').trim() : v;
  }
  for (const [path, value, max] of [
    ['tags', at(body, 'tags'), Number.MAX_SAFE_INTEGER],
    ['platforms.youtube.tags', at(body, 'platforms', 'youtube', 'tags'), LIMITS.youtubeTagsTotal],
  ] as const) {
    const tags = readTags(value, max);
    if (typeof tags === 'string') return { ok: false, message: tags };
    if (tags) set[path] = tags;
  }
  if (Object.keys(set).length === 0) return { ok: false, message: 'Nothing to save.' };
  return { ok: true, set };
}
