import type { MetadataOutput } from '../llm/prompts';
import { MIN_GAP_SEC } from '../chapterGenerator';
import { xLength } from '../social/lxRules';

/**
 * Turns the model's answer into a draft that fits each platform, and checks
 * the owner's edits. Pure, so the limits are checked without a database.
 *
 * Limits (each platform's help pages, 2026): YouTube title 100 characters,
 * description 5,000, tags 500 in total; TikTok caption 2,200 (some accounts
 * get more, this is safe everywhere); LinkedIn post 3,000; Instagram caption
 * 2,200 with at most 30 hashtags; X 280 weighted characters (lxRules
 * xLength: links count 23, wide characters 2); Facebook title 255 (the
 * composer's META_LIMITS) and description kept to 5,000 to stay readable.
 */

export const LIMITS = {
  title: 100,
  description: 5000,
  youtubeTitle: 100,
  youtubeDescription: 5000,
  youtubeTagsTotal: 500,
  tiktokCaption: 2200,
  linkedinPost: 3000,
  instagramCaption: 2200,
  instagramHashtags: 30,
  xPost: 280,
  facebookTitle: 255,
  facebookDescription: 5000,
} as const;

const MAX_TITLES = 5;
const MAX_TAGS = 15;
const MAX_HASHTAGS = 5;
const MIN_CHAPTERS = 3;

export interface DraftChapter { startSec: number; title: string }

export interface DraftFields {
  titles: string[];
  chosenTitle: string;
  description: string;
  tags: string[];
  hashtags: string[];
  platforms: {
    youtube: { title: string; description: string; tags: string[] };
    tiktok: { caption: string };
    linkedin: { post: string };
    instagram: { caption: string };
    x: { post: string };
    facebook: { title: string; description: string };
  };
  chaptersIncluded: boolean;
}

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** At most `max` characters, cut on a word with an ellipsis. */
export function fit(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.lastIndexOf(' ', max - 1);
  return `${t.slice(0, cut > max * 0.6 ? cut : max - 1).trimEnd()}…`;
}

function unique(list: string[]): string[] {
  const seen = new Set<string>();
  return list.filter((x) => { const k = x.toLowerCase(); if (!x || seen.has(k)) return false; seen.add(k); return true; });
}

export const cleanTags = (tags: string[]): string[] => unique(tags.map((t) => oneLine(t).replace(/^#+/, '').replace(/,/g, ''))).slice(0, MAX_TAGS);

export function cleanHashtags(tags: string[]): string[] {
  const words = tags.map((t) => oneLine(t).replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, ''));
  return unique(words).slice(0, MAX_HASHTAGS).map((w) => `#${w}`);
}

/** YouTube counts the tag field as a whole; keep tags in order until it is full. */
export function tagsWithin(tags: string[], total: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (const t of tags) {
    const cost = t.length + (t.includes(' ') ? 2 : 0) + (out.length ? 1 : 0);
    if (used + cost > total) break;
    out.push(t);
    used += cost;
  }
  return out;
}

const pad = (n: number): string => String(n).padStart(2, '0');

function stamp(sec: number, hours: boolean): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return hours ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/**
 * The chapters YouTube will accept (its help page, and the rule the chapter
 * editor already keeps, chapterGenerator MIN_GAP_SEC): the first at 0:00,
 * each at least 10 seconds after the one before it as printed (whole seconds,
 * which is all YouTube sees),
 * the last at least 10 seconds before the end when the length is known, a
 * title on every line, and three or more of them. A chapter that breaks the
 * gap is left out rather than moved (moving it would put it mid-sentence);
 * an export cut from a longer edit is where that happens.
 */
export function youtubeChapterList(chapters: DraftChapter[], durationSec?: number): DraftChapter[] {
  const sorted = [...chapters].map((c) => ({ startSec: c.startSec, title: oneLine(c.title) })).filter((c) => c.title && Number.isFinite(c.startSec) && c.startSec >= 0).sort((a, b) => a.startSec - b.startSec);
  const out: DraftChapter[] = [];
  const end = durationSec && durationSec > 0 ? Math.floor(durationSec) : Infinity;
  for (const c of sorted) {
    const at = out.length === 0 ? 0 : Math.floor(c.startSec);
    if (out.length && at - Math.floor(out[out.length - 1].startSec) < MIN_GAP_SEC) continue;
    if (out.length && end - at < MIN_GAP_SEC) continue;
    out.push({ startSec: at, title: c.title });
  }
  return out.length >= MIN_CHAPTERS ? out : [];
}

/** "0:00 Title" lines YouTube turns into chapters; empty when it would ignore them (see youtubeChapterList). */
export function youtubeChapters(chapters: DraftChapter[], durationSec?: number): string {
  const list = youtubeChapterList(chapters, durationSec);
  const hours = list.some((c) => c.startSec >= 3600);
  return list.map((c) => `${stamp(c.startSec, hours)} ${c.title}`).join('\n');
}

function withSuffix(body: string, suffix: string, max: number): string {
  if (!suffix) return fit(body, max);
  return `${fit(body, Math.max(0, max - suffix.length - 2))}\n\n${suffix}`;
}

/** Cut on a word until X's weighted count fits (lxRules xLength). */
export function fitX(text: string, max = LIMITS.xPost): string {
  let t = oneLine(text);
  while (t && xLength(t) > max) t = fit(t, Math.max(1, t.length - Math.max(1, xLength(t) - max)));
  return t;
}

/** The platforms added after the first three; an older answer without them gets them from the general copy. */
function laterPlatforms(out: MetadataOutput, title: string, description: string, hashtags: string[]): Pick<DraftFields['platforms'], 'instagram' | 'x' | 'facebook'> {
  const igTags = hashtags.slice(0, LIMITS.instagramHashtags).join(' ');
  const igBody = (out.instagram?.caption ?? '').trim() || out.tiktok.caption.trim();
  return {
    instagram: { caption: igTags ? `${fit(igBody, LIMITS.instagramCaption - igTags.length - 2)}\n\n${igTags}` : fit(igBody, LIMITS.instagramCaption) },
    x: { post: fitX((out.x?.post ?? '').trim() || out.tiktok.caption) },
    facebook: {
      title: fit(oneLine((out.facebook?.title ?? '').trim() || title), LIMITS.facebookTitle),
      description: fit((out.facebook?.description ?? '').trim() || description, LIMITS.facebookDescription),
    },
  };
}

export function buildDraft(out: MetadataOutput, chapters: DraftChapter[], durationSec?: number): DraftFields {
  const titles = unique(out.titles.map((t) => fit(oneLine(t), LIMITS.title))).slice(0, MAX_TITLES);
  const youtubeTitle = fit(oneLine(out.youtube.title), LIMITS.youtubeTitle) || titles[0] || '';
  const allTitles = titles.length ? titles : [youtubeTitle].filter(Boolean);
  const tags = cleanTags(out.tags);
  const hashtags = cleanHashtags(out.hashtags);
  const chapterText = youtubeChapters(chapters, durationSec);
  const ytDescription = withSuffix(out.youtube.description.trim(), chapterText ? `Chapters\n${chapterText}` : '', LIMITS.youtubeDescription);
  const tagLine = hashtags.join(' ');
  return {
    titles: allTitles,
    chosenTitle: youtubeTitle && allTitles.includes(youtubeTitle) ? youtubeTitle : allTitles[0] ?? '',
    description: fit(out.description, LIMITS.description),
    tags,
    hashtags,
    platforms: {
      youtube: { title: youtubeTitle, description: ytDescription, tags: tagsWithin(tags, LIMITS.youtubeTagsTotal) },
      tiktok: { caption: tagLine ? `${fit(out.tiktok.caption, LIMITS.tiktokCaption - tagLine.length - 1)} ${tagLine}` : fit(out.tiktok.caption, LIMITS.tiktokCaption) },
      linkedin: { post: withSuffix(out.linkedin.post.trim(), hashtags.slice(0, 3).join(' '), LIMITS.linkedinPost) },
      ...laterPlatforms(out, youtubeTitle || allTitles[0] || '', fit(out.description, LIMITS.description), hashtags),
    },
    chaptersIncluded: Boolean(chapterText),
  };
}
