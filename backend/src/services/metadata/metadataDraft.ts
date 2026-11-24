import type { MetadataOutput } from '../llm/prompts';

/**
 * Turns the model's answer into a draft that fits each platform, and checks
 * the owner's edits. Pure, so the limits are checked without a database.
 *
 * Limits (each platform's help pages, 2026): YouTube title 100 characters,
 * description 5,000, tags 500 in total; TikTok caption 2,200 (some accounts
 * get more, this is safe everywhere); LinkedIn post 3,000.
 */

export const LIMITS = {
  title: 100,
  description: 5000,
  youtubeTitle: 100,
  youtubeDescription: 5000,
  youtubeTagsTotal: 500,
  tiktokCaption: 2200,
  linkedinPost: 3000,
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

/** "0:00 Title" lines YouTube turns into chapters; empty when it would ignore them (fewer than 3). */
export function youtubeChapters(chapters: DraftChapter[]): string {
  if (chapters.length < MIN_CHAPTERS) return '';
  const sorted = [...chapters].sort((a, b) => a.startSec - b.startSec);
  const hours = sorted.some((c) => c.startSec >= 3600);
  return sorted.map((c, i) => `${stamp(i === 0 ? 0 : c.startSec, hours)} ${oneLine(c.title)}`).join('\n');
}

function withSuffix(body: string, suffix: string, max: number): string {
  if (!suffix) return fit(body, max);
  return `${fit(body, Math.max(0, max - suffix.length - 2))}\n\n${suffix}`;
}

export function buildDraft(out: MetadataOutput, chapters: DraftChapter[]): DraftFields {
  const titles = unique(out.titles.map((t) => fit(oneLine(t), LIMITS.title))).slice(0, MAX_TITLES);
  const youtubeTitle = fit(oneLine(out.youtube.title), LIMITS.youtubeTitle) || titles[0] || '';
  const allTitles = titles.length ? titles : [youtubeTitle].filter(Boolean);
  const tags = cleanTags(out.tags);
  const hashtags = cleanHashtags(out.hashtags);
  const chapterText = youtubeChapters(chapters);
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
    },
    chaptersIncluded: Boolean(chapterText),
  };
}
