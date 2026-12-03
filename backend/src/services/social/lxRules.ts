import { LI_LIMITS } from './linkedinApi';
import { X_LIMITS } from './xApi';
import type { Checked } from './postRules';
import { comingSoon } from '../../utils/comingSoon';

/**
 * What a LinkedIn or X post may say, checked before anything is queued (no
 * database, no network), and whether the video fits the platform.
 * - LinkedIn: commentary up to 3,000 characters, posted as the member or as
 *   a Company Page they administer (only with organization posting on).
 * - X: 280 weighted characters (or the account's own longer limit), a
 *   video of 140 s and 512 MB at most. `thread` is the hook for posting the
 *   AI repurpose drafts as a thread later: each part is checked the same way
 *   and posted as a reply to the one before (the composer does not offer it
 *   yet).
 */

export interface LinkedinFields {
  commentary: string;
  /** The video's title on LinkedIn (not shown in the feed for most posts). */
  title: string;
  /** 'member' or a Company Page urn (urn:li:organization:N) from the account. */
  author: string;
}

export interface XFields {
  text: string;
  /** Later parts of a thread, each posted as a reply (hook, empty for now). */
  thread: string[];
  /** Set by posts.ts only (aiDisclosure.ts): the platform's AI label field is sent. */
  aiGenerated?: boolean;
}

export const X_THREAD_MAX = 24;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function checkLinkedin(input: unknown, opts: { orgPosting: boolean; organizations: Array<{ urn: string }>; fallbackTitle: string }): Checked<LinkedinFields> {
  const x = rec(input);
  const errors: string[] = [];
  const commentary = str(x.commentary).trim();
  if (commentary.length > LI_LIMITS.commentary) errors.push(`Keep the LinkedIn post to ${LI_LIMITS.commentary.toLocaleString('en-US')} characters.`);
  const asked = str(x.author) || 'member';
  if (asked !== 'member') {
    if (!opts.orgPosting) errors.push(`${comingSoon('Posting as a Company Page')} Post as yourself.`);
    else if (!opts.organizations.some((o) => o.urn === asked)) errors.push('You are not an admin of that Company Page on LinkedIn. Pick another.');
  }
  const title = (str(x.title).replace(/\s+/g, ' ').trim() || opts.fallbackTitle).slice(0, 200);
  if (errors.length) return { ok: false, errors };
  return { ok: true, notes: [], value: { commentary, title, author: asked } };
}

/**
 * X's weighted length (twitter-text v3): characters in the common Latin,
 * punctuation and symbol ranges count 1, everything else 2, every link 23.
 * Emoji sequences joined by ZWJ count per code point here (a little
 * stricter than X).
 */
export function xLength(text: string): number {
  const URL = /https?:\/\/[^\s]+/gi;
  const links = text.match(URL) ?? [];
  let n = links.length * 23;
  for (const ch of text.replace(URL, '')) {
    const c = ch.codePointAt(0) ?? 0;
    const light = c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247);
    n += light ? 1 : 2;
  }
  return n;
}

export function checkX(input: unknown, textLimit: number = X_LIMITS.text): Checked<XFields> {
  const x = rec(input);
  const errors: string[] = [];
  const text = str(x.text).trim();
  const limit = textLimit > 0 ? textLimit : X_LIMITS.text;
  if (!text) errors.push('Write the text of the X post.');
  if (xLength(text) > limit) errors.push(`Keep the X post to ${limit.toLocaleString('en-US')} characters (links count as 23).`);
  const thread = (Array.isArray(x.thread) ? x.thread : []).map((t) => str(t).trim()).filter(Boolean);
  if (thread.length > X_THREAD_MAX) errors.push(`Keep the thread to ${X_THREAD_MAX} more posts.`);
  if (thread.some((t) => xLength(t) > limit)) errors.push(`Keep each post of the thread to ${limit.toLocaleString('en-US')} characters.`);
  if (errors.length) return { ok: false, errors };
  return { ok: true, notes: [], value: { text, thread } };
}

/** Whether the video itself fits: a sentence when it does not, else null. */
export function lxSourceProblem(platform: 'linkedin' | 'x', src: { size: number; durationSec?: number; contentType: string }): string | null {
  const sec = src.durationSec ?? 0;
  if (platform === 'linkedin') {
    if (src.contentType !== 'video/mp4') return 'LinkedIn takes MP4 videos. Export as MP4 and publish that.';
    if (src.size > LI_LIMITS.maxBytes) return 'LinkedIn takes videos up to 500 MB. Export a smaller file.';
    if (src.size < LI_LIMITS.minBytes) return 'The video is too small for LinkedIn.';
    if (sec && sec > LI_LIMITS.maxSec) return 'LinkedIn takes videos up to 30 minutes. Publish a clip instead.';
    if (sec && sec < LI_LIMITS.minSec) return 'LinkedIn needs a video of at least 3 seconds.';
    return null;
  }
  if (src.contentType !== 'video/mp4' && src.contentType !== 'video/quicktime') return 'X takes MP4 or MOV videos. Export as MP4 and publish that.';
  if (src.size > X_LIMITS.maxBytes) return 'X takes videos up to 512 MB. Export a smaller file.';
  if (sec && sec > X_LIMITS.maxSec) return `X takes videos up to ${X_LIMITS.maxSec} seconds. Publish a clip instead.`;
  if (sec && sec < X_LIMITS.minSec) return 'X needs a video of at least half a second.';
  return null;
}
