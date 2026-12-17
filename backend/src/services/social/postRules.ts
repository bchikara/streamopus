/**
 * What a post may say and how private it is, checked before anything is
 * queued (no database, no network). The audit flags decide privacy:
 * - YouTube: a Google Cloud project that has not passed YouTube's API audit
 *   can only upload private videos (YouTube locks them private), so until
 *   YOUTUBE_AUDITED=1 every upload is private, whatever was asked.
 *   Made for kids is required (COPPA): the person must answer it.
 * - TikTok: an app that has not passed the Content Posting audit may only
 *   post SELF_ONLY. Until TIKTOK_AUDITED=1 the default is a draft sent to
 *   the creator's inbox; a direct post is allowed only as "Only me".
 *   Audited direct posts need a privacy choice (TikTok's guidelines: no
 *   default) from the creator's own options.
 */

export const YT_PRIVACY = ['private', 'unlisted', 'public'] as const;
export type YtPrivacy = (typeof YT_PRIVACY)[number];

/** YouTube's assignable categories (videoCategories.list, regionCode US), most used first. */
export const YT_CATEGORIES: ReadonlyArray<{ id: string; name: string }> = [
  { id: '22', name: 'People & Blogs' }, { id: '27', name: 'Education' }, { id: '28', name: 'Science & Technology' },
  { id: '24', name: 'Entertainment' }, { id: '26', name: 'Howto & Style' }, { id: '25', name: 'News & Politics' },
  { id: '23', name: 'Comedy' }, { id: '20', name: 'Gaming' }, { id: '10', name: 'Music' }, { id: '17', name: 'Sports' },
  { id: '1', name: 'Film & Animation' }, { id: '2', name: 'Autos & Vehicles' }, { id: '15', name: 'Pets & Animals' },
  { id: '19', name: 'Travel & Events' }, { id: '29', name: 'Nonprofits & Activism' },
];
export const DEFAULT_CATEGORY = '22';

export const LIMITS = { ytTitle: 100, ytDescription: 5000, ytTagsTotal: 500, ttCaption: 2200 } as const;

export interface YoutubeFields {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacy: YtPrivacy;
  madeForKids: boolean;
  /** Set the export's or clip's cover as the custom thumbnail. */
  thumbnail: boolean;
  /** Add the export's chapters to the description as timestamps. */
  chapters: boolean;
  /** Caption tracks to add after the upload (Cue language codes: the transcript's own and translations; youtubeCaptions.ts). */
  captions?: string[];
  /** Set by posts.ts only (aiDisclosure.ts): the platform's AI label field is sent. */
  aiGenerated?: boolean;
  /** Set by posts.ts only (paidPartnership.ts): the platform's paid-partnership switch is sent. */
  paidPartnership?: boolean;
}

export type TiktokMode = 'direct' | 'inbox';
export interface TiktokFields {
  caption: string;
  mode: TiktokMode;
  /** PUBLIC_TO_EVERYONE, MUTUAL_FOLLOW_FRIENDS, FOLLOWER_OF_CREATOR or SELF_ONLY; empty for an inbox draft. */
  privacy: string;
  disableComment: boolean;
  disableDuet: boolean;
  disableStitch: boolean;
  /** Set by posts.ts only (aiDisclosure.ts): the platform's AI label field is sent. */
  aiGenerated?: boolean;
  /** Set by posts.ts only (paidPartnership.ts): the platform's paid-partnership switch is sent. */
  paidPartnership?: boolean;
}

export type Checked<T> = { ok: true; value: T; notes: string[] } | { ok: false; errors: string[] };

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

export function cleanTags(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of list) {
    const tag = oneLine(str(t)).replace(/^#+/, '').replace(/[<>,"]/g, '');
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out;
}

/** YouTube counts a tag with a space as its length plus two (it is quoted). */
export const tagsLength = (tags: string[]): number => tags.reduce((n, t) => n + t.length + (t.includes(' ') ? 2 : 0), 0) + Math.max(0, tags.length - 1);

export function checkYoutube(input: unknown, audited: boolean): Checked<YoutubeFields> {
  const x = rec(input);
  const errors: string[] = [];
  const notes: string[] = [];
  const title = oneLine(str(x.title));
  const description = str(x.description).trim();
  const tags = cleanTags(x.tags);
  if (!title) errors.push('Give the video a title.');
  if (title.length > LIMITS.ytTitle) errors.push(`Keep the title to ${LIMITS.ytTitle} characters.`);
  if (/[<>]/.test(title) || /[<>]/.test(description)) errors.push('YouTube does not allow < or > in the title or description.');
  if (description.length > LIMITS.ytDescription) errors.push(`Keep the description to ${LIMITS.ytDescription.toLocaleString('en-US')} characters.`);
  if (tagsLength(tags) > LIMITS.ytTagsTotal) errors.push(`Keep the tags to ${LIMITS.ytTagsTotal} characters in all.`);
  if (typeof x.madeForKids !== 'boolean') errors.push('Say whether the video is made for kids. YouTube requires it.');
  const categoryId = YT_CATEGORIES.some((c) => c.id === str(x.categoryId)) ? str(x.categoryId) : DEFAULT_CATEGORY;
  const asked = (YT_PRIVACY as readonly string[]).includes(str(x.privacy)) ? (str(x.privacy) as YtPrivacy) : 'private';
  const privacy: YtPrivacy = audited ? asked : 'private';
  if (!audited && asked !== 'private') notes.push('Uploaded as private: YouTube has not approved Cue yet.');
  const captions = cleanCaptionLanguages(x.captions);
  if (captions === null) errors.push(`Pick at most ${MAX_CAPTIONS} caption languages.`);
  if (errors.length) return { ok: false, errors };
  return {
    ok: true, notes,
    value: { title, description, tags, categoryId, privacy, madeForKids: x.madeForKids === true, thumbnail: x.thumbnail !== false, chapters: x.chapters !== false, ...(captions?.length ? { captions } : {}) },
  };
}

const MAX_CAPTIONS = 6;
const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

/** Caption languages asked for: language codes only, each once; null when there are too many. Unknown shapes are dropped. */
export function cleanCaptionLanguages(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return [];
  const out = [...new Set(raw.filter((v): v is string => typeof v === 'string' && LANGUAGE_CODE.test(v)))];
  return out.length > MAX_CAPTIONS ? null : out;
}

export function checkTiktok(input: unknown, audited: boolean, allowedPrivacy?: string[]): Checked<TiktokFields> {
  const x = rec(input);
  const errors: string[] = [];
  const caption = str(x.caption).trim();
  if (caption.length > LIMITS.ttCaption) errors.push(`Keep the caption to ${LIMITS.ttCaption.toLocaleString('en-US')} characters.`);
  const mode: TiktokMode = x.mode === 'direct' ? 'direct' : 'inbox';
  let privacy = mode === 'direct' ? str(x.privacy) : '';
  if (mode === 'direct' && !audited) {
    if (privacy && privacy !== 'SELF_ONLY') errors.push('Until TikTok approves Cue, a direct post can only be Only me. Send it to your drafts to post it publicly from the app.');
    privacy = 'SELF_ONLY';
  }
  if (mode === 'direct' && audited && !privacy) errors.push('Pick who can see the TikTok post.');
  if (mode === 'direct' && privacy && allowedPrivacy && allowedPrivacy.length && !allowedPrivacy.includes(privacy)) errors.push('That privacy choice is not offered for this TikTok account. Pick another.');
  if (errors.length) return { ok: false, errors };
  return {
    ok: true, notes: [],
    value: { caption, mode, privacy, disableComment: x.disableComment === true, disableDuet: x.disableDuet === true, disableStitch: x.disableStitch === true },
  };
}

/**
 * When YouTube should make the video public by itself (publishAt): only for
 * an audited project posting publicly at a time in the future. Otherwise
 * Cue's own queue uploads at the chosen time.
 */
export function youtubePublishAt(fields: Pick<YoutubeFields, 'privacy'>, audited: boolean, scheduledAt: Date | null, now = Date.now()): string | undefined {
  if (!audited || fields.privacy !== 'public' || !scheduledAt) return undefined;
  return scheduledAt.getTime() > now + 15 * 60_000 ? scheduledAt.toISOString() : undefined;
}

/** A schedule time: none (post now), or a time from now up to a year ahead. */
export function checkSchedule(raw: unknown, now = Date.now()): { ok: true; at: Date | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, at: null };
  const at = new Date(str(raw) || Number.NaN);
  if (Number.isNaN(at.getTime())) return { ok: false, error: 'That schedule time is not a date.' };
  if (at.getTime() < now - 60_000) return { ok: false, error: 'Pick a time in the future.' };
  if (at.getTime() > now + 365 * 86_400_000) return { ok: false, error: 'Pick a time within the next year.' };
  return { ok: true, at };
}

/** The description with the chapters added as YouTube timestamps (three or more, the first at 0:00). */
export function withChapters(description: string, chapterText: string, max = 5000): string {
  if (!chapterText || description.includes(chapterText)) return description;
  const tail = `\n\nChapters\n${chapterText}`;
  return description.length + tail.length <= max ? `${description.trim()}${tail}` : description;
}
