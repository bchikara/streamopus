/**
 * Post copy checks per platform (ana-seo-sentiment), pure. vidIQ / TubeBuddy
 * pattern: a short checklist beside the fields, each line pass or a plain tip,
 * and a fix the person sees before anything posts. Never a gamified dial.
 *
 * What is checked, per platform, from the copy the composer holds:
 * - title length (YouTube, Facebook): long enough to say what it is, short
 *   enough not to be cut in search and suggested lists;
 * - description or caption length: the first line is what shows before "more";
 * - the focus keyword in the title and in the first line;
 * - hashtags: a few, not a wall (each platform's own habit);
 * - tags (YouTube): enough to cover spellings, under YouTube's 500 characters;
 * - chapters (YouTube, when the video has them): timestamps in the description;
 * - captions: a caption track (YouTube) or captions on the video.
 * Numbers are the platforms' published limits and widely used guidance
 * (OWNER-CONFIRM: guidance, not platform rules; a passing check promises nothing).
 */

export const SEO_PLATFORMS = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'] as const;
export type SeoPlatform = (typeof SEO_PLATFORMS)[number];
export const isSeoPlatform = (v: unknown): v is SeoPlatform => typeof v === 'string' && (SEO_PLATFORMS as readonly string[]).includes(v);

export interface SeoCopy {
  platform: SeoPlatform;
  /** YouTube and Facebook only; '' elsewhere. */
  title: string;
  /** Description or caption (TikTok, Instagram caption, LinkedIn commentary, X text). */
  description: string;
  /** YouTube tags. */
  tags: string[];
  /** The word or phrase the post should be found by; '' = worked out from the copy. */
  keyword: string;
  /** The video has 3+ chapters (null: not known). */
  hasChapters: boolean | null;
  /** Chapters will be added to the description by Cue (YouTube switch). */
  chaptersOn: boolean;
  /** A caption track is picked, or the video carries captions (null: not known, check left out). */
  captions: boolean | null;
  /** The post has no title on this platform (a Facebook Reel). */
  noTitle?: boolean;
}

export type SeoCheckId = 'title-length' | 'keyword-title' | 'text-length' | 'keyword-first-line' | 'hashtags' | 'tags' | 'chapters' | 'captions';

export interface SeoCheck {
  id: SeoCheckId;
  ok: boolean;
  /** What is checked, as a short line ("Title 20-70 characters"). */
  label: string;
  /** When not ok: what to change, in plain words. */
  tip?: string;
  /** "Fix it" can change this one without the AI. */
  fixable: boolean;
}

export interface SeoReport { platform: SeoPlatform; keyword: string; passed: number; total: number; checks: SeoCheck[] }

interface Spec {
  title?: { min: number; max: number };
  text: { min: number; max: number; firstLine: number; name: string };
  hashtags: { min: number; max: number };
  tags?: boolean;
  chapters?: boolean;
}

/** Per platform: what each field is called and the ranges checked. */
export const SEO_SPECS: Record<SeoPlatform, Spec> = {
  youtube: { title: { min: 20, max: 70 }, text: { min: 200, max: 5000, firstLine: 150, name: 'Description' }, hashtags: { min: 1, max: 3 }, tags: true, chapters: true },
  tiktok: { text: { min: 50, max: 2200, firstLine: 100, name: 'Caption' }, hashtags: { min: 3, max: 5 } },
  instagram: { text: { min: 50, max: 2200, firstLine: 125, name: 'Caption' }, hashtags: { min: 3, max: 10 } },
  facebook: { title: { min: 20, max: 70 }, text: { min: 50, max: 5000, firstLine: 125, name: 'Description' }, hashtags: { min: 1, max: 3 } },
  linkedin: { text: { min: 100, max: 3000, firstLine: 210, name: 'Post text' }, hashtags: { min: 1, max: 5 } },
  x: { text: { min: 30, max: 280, firstLine: 280, name: 'Post text' }, hashtags: { min: 1, max: 2 } },
};

const STOP = new Set(('a an the and or but of to in on at for with from by is are was were be been it its this that these those you your we our i me my '
  + 'he she they them his her their what how why when where who which do does did not no yes so if as about into over than then just very can '
  + 'will would should could more most some any all one two new get got make made like episode part video clip full').split(' '));

/** Whole words, lower case, letters and digits only. */
export const wordsOf = (s: string): string[] => s.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];

/** The focus keyword: the one asked for, else the first tag, else the title's (or text's) most repeated content word. */
export function focusKeyword(c: Pick<SeoCopy, 'keyword' | 'tags' | 'title' | 'description'>): string {
  const asked = c.keyword.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
  if (asked) return asked;
  const tag = c.tags.map((t) => t.trim().toLowerCase()).find((t) => t.length >= 3 && !STOP.has(t));
  if (tag) return tag.slice(0, 60);
  const pool = [...wordsOf(c.title), ...wordsOf(c.title), ...wordsOf(c.description.split('\n')[0] ?? '')].filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
  const counts = new Map<string, number>();
  for (const w of pool) counts.set(w, (counts.get(w) ?? 0) + 1);
  let best = '';
  for (const [w, n] of counts) if (n > (counts.get(best) ?? 0)) best = w;
  return best;
}

/** Whether every word of the keyword appears in `text` as whole words. */
export function hasKeyword(text: string, keyword: string): boolean {
  const need = wordsOf(keyword);
  if (!need.length) return true;
  const have = new Set(wordsOf(text));
  return need.every((w) => have.has(w) || have.has(`${w}s`) || (w.endsWith('s') && have.has(w.slice(0, -1))));
}

export const HASHTAG_RE = /(^|\s)#[\p{L}\p{N}_]+/gu;
export const hashtagsOf = (text: string): string[] => (text.match(HASHTAG_RE) ?? []).map((h) => h.trim().toLowerCase());
export const firstLineOf = (text: string, max: number): string => (text.split('\n').find((l) => l.trim()) ?? '').slice(0, max);
const CHAPTER_RE = /^\s*\(?0?0:00\)?\s+\S/m;
export const hasChapterLines = (text: string): boolean => CHAPTER_RE.test(text);

const range = (n: number, min: number, max: number): boolean => n >= min && n <= max;

function titleChecks(c: SeoCopy, s: Spec, kw: string): SeoCheck[] {
  if (!s.title || c.noTitle) return [];
  const n = c.title.trim().length;
  return [
    { id: 'title-length', ok: range(n, s.title.min, s.title.max), label: `Title ${s.title.min}-${s.title.max} characters`, fixable: n > s.title.max,
      tip: n < s.title.min ? 'Say what the video is about in a few more words.' : `Shorten it: past ${s.title.max} characters the title is cut in search.` },
    { id: 'keyword-title', ok: !kw || hasKeyword(c.title, kw), label: 'Keyword in the title', fixable: true, tip: `Put "${kw}" in the title, near the start.` },
  ];
}

function textChecks(c: SeoCopy, s: Spec, kw: string): SeoCheck[] {
  const n = c.description.trim().length;
  const tags = hashtagsOf(c.description).length;
  const t = s.text;
  return [
    { id: 'text-length', ok: range(n, t.min, t.max), label: `${t.name} ${t.min}+ characters`, fixable: n > t.max,
      tip: n < t.min ? `Add a sentence or two: what happens, who is in it, why watch. Only the first ${t.firstLine} characters show before "more".` : `Shorten it to ${t.max} characters.` },
    { id: 'keyword-first-line', ok: !kw || hasKeyword(firstLineOf(c.description, t.firstLine), kw), label: 'Keyword in the first line', fixable: true, tip: `Start with a line that says "${kw}": it is what shows before "more".` },
    { id: 'hashtags', ok: range(tags, s.hashtags.min, s.hashtags.max), label: `${s.hashtags.min === s.hashtags.max ? s.hashtags.min : `${s.hashtags.min}-${s.hashtags.max}`} hashtags`, fixable: true,
      tip: tags < s.hashtags.min ? `Add ${s.hashtags.min - tags} hashtag${s.hashtags.min - tags === 1 ? '' : 's'} people search for.` : `Keep ${s.hashtags.max}: more looks like spam and can hide the post.` },
  ];
}

function youtubeChecks(c: SeoCopy, s: Spec): SeoCheck[] {
  const out: SeoCheck[] = [];
  if (s.tags) {
    const chars = c.tags.join(',').length;
    out.push({ id: 'tags', ok: c.tags.length >= 5 && chars <= 500, label: '5+ tags, 500 characters in all', fixable: true,
      tip: chars > 500 ? 'YouTube takes 500 characters of tags at most: drop the weakest.' : 'Add tags for the topic, the guest and common spellings.' });
  }
  if (s.chapters && c.hasChapters) out.push({ id: 'chapters', ok: c.chaptersOn || hasChapterLines(c.description), label: 'Chapters in the description', fixable: true, tip: 'Turn on chapters: YouTube shows them in search and on the progress bar.' });
  return out;
}

/** The checklist for one platform's copy. */
export function scoreCopy(c: SeoCopy): SeoReport {
  const s = SEO_SPECS[c.platform];
  const kw = focusKeyword(c);
  const checks = [...titleChecks(c, s, kw), ...textChecks(c, s, kw), ...(c.platform === 'youtube' ? youtubeChecks(c, s) : [])];
  if (c.captions !== null) checks.push({ id: 'captions', ok: c.captions, label: 'Captions', fixable: false, tip: c.platform === 'youtube' ? 'Pick a caption track below: captions are read by search.' : 'Most people watch without sound: use a clip with captions on it.' });
  const clean = checks.map((x) => (x.ok ? { id: x.id, ok: true, label: x.label, fixable: false } : x));
  return { platform: c.platform, keyword: kw, passed: clean.filter((x) => x.ok).length, total: clean.length, checks: clean };
}

/** Cuts at a word boundary under `max` (no trailing punctuation left hanging). */
export function cutWords(s: string, max: number): string {
  const t = s.trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max + 1);
  const at = head.lastIndexOf(' ');
  return (at > max * 0.5 ? head.slice(0, at) : t.slice(0, max)).replace(/[\s,;:.\-|]+$/u, '');
}

const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);
const tagOf = (w: string): string => `#${wordsOf(w).join('')}`;

/** Hashtags to add, from the keyword and tags, never one already there. */
function moreHashtags(c: SeoCopy, kw: string, need: number): string[] {
  const have = new Set(hashtagsOf(c.description));
  const pool = [kw, ...c.tags, ...wordsOf(c.title).filter((w) => w.length >= 4 && !STOP.has(w))].map(tagOf).filter((h) => h.length > 2 && h.length <= 30);
  const out: string[] = [];
  for (const h of pool) if (!have.has(h) && !out.includes(h) && out.length < need) out.push(h);
  return out;
}

function fixHashtags(text: string, c: SeoCopy, kw: string, s: Spec): string {
  const tags = hashtagsOf(text);
  if (tags.length > s.hashtags.max) {
    let kept = 0;
    return text.replace(HASHTAG_RE, (m) => (++kept <= s.hashtags.max ? m : m.startsWith(' ') || m.startsWith('\n') ? m[0] : '')).replace(/[ \t]+$/gm, '').trim();
  }
  if (tags.length < s.hashtags.min) {
    const add = moreHashtags({ ...c, description: text }, kw, s.hashtags.min - tags.length);
    if (add.length && text.length + add.join(' ').length + 2 <= s.text.max) return `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${add.join(' ')}`;
  }
  return text;
}

export interface SeoFields { title: string; description: string; tags: string[]; chaptersOn: boolean }

/**
 * The rules' "Fix it" (no AI): only what can be done without inventing
 * anything. Shortens what is too long, puts the keyword into the title and
 * first line, trims or adds hashtags from the post's own words, adds the
 * keyword as a tag, turns chapters on. A too-short description stays short:
 * only a person (or the AI) can say more.
 */
export function rulesFix(c: SeoCopy): SeoFields {
  const s = SEO_SPECS[c.platform];
  const kw = focusKeyword(c);
  let title = c.title;
  let text = c.description;
  const titled = Boolean(s.title) && !c.noTitle;
  if (titled && kw && !hasKeyword(title, kw)) title = `${cap(kw)}: ${title.trim()}`.trim().replace(/:\s*$/, '');
  if (titled && s.title && title.length > s.title.max) title = cutWords(title, s.title.max);
  if (kw && !hasKeyword(firstLineOf(text, s.text.firstLine), kw)) {
    const lead = cutWords(titled && title.trim() ? title.trim() : cap(kw), Math.min(100, s.text.firstLine));
    text = hasKeyword(lead, kw) ? `${lead}${text.trim() ? '\n\n' : ''}${text.trim()}` : `${cap(kw)}. ${text.trim()}`.trim();
  }
  text = fixHashtags(text, c, kw, s);
  if (text.length > s.text.max) text = cutWords(text, s.text.max);
  let tags = c.tags;
  if (s.tags) {
    const extra = [kw, ...wordsOf(title).filter((w) => w.length >= 4 && !STOP.has(w))].filter((t) => t && !tags.some((x) => x.toLowerCase() === t));
    tags = [...tags, ...extra].slice(0, 15);
    while (tags.length > 1 && tags.join(',').length > 500) tags = tags.slice(0, -1);
  }
  return { title, description: text, tags, chaptersOn: c.chaptersOn || Boolean(s.chapters && c.hasChapters) };
}

/** A model's rewrite, held to the same limits (titles and text cut, tags capped); anything empty keeps the person's own. */
export function fitFields(c: SeoCopy, f: SeoFields): SeoFields {
  const s = SEO_SPECS[c.platform];
  const title = s.title && !c.noTitle ? cutWords(f.title.replace(/\s+/g, ' ').trim() || c.title, Math.min(100, s.title.max + 30)) : '';
  const description = cutWords(f.description.trim() || c.description, s.text.max);
  let tags = s.tags ? f.tags.map((t) => t.replace(/[<>,]/g, '').trim()).filter((t) => t && t.length <= 60).slice(0, 15) : c.tags;
  while (tags.length > 1 && tags.join(',').length > 500) tags = tags.slice(0, -1);
  return { title, description, tags: s.tags && !tags.length ? c.tags : tags, chaptersOn: c.chaptersOn || Boolean(s.chapters && c.hasChapters) };
}

/** Reads a request body into copy to check; null when it is not one. */
export function readCopy(body: unknown): SeoCopy | null {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (!isSeoPlatform(b.platform)) return null;
  const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
  const tags = Array.isArray(b.tags) ? b.tags.filter((t): t is string => typeof t === 'string').slice(0, 60).map((t) => t.slice(0, 100)) : [];
  const tri = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
  return {
    platform: b.platform, title: str(b.title, 300), description: str(b.description, 6000), tags, keyword: str(b.keyword, 60),
    hasChapters: tri(b.hasChapters), chaptersOn: b.chaptersOn === true, captions: tri(b.captions), noTitle: b.noTitle === true,
  };
}
