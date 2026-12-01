import { META_LIMITS } from './metaRules';
import { LI_LIMITS } from './linkedinApi';
import { X_LIMITS } from './xApi';
import type { PublishPlatform } from './types';

/**
 * What each platform takes, as data the composer shows live and the server
 * checks again before anything is queued: text fields with their lengths,
 * and the file (size, length, shape). Pure. Sources:
 * - YouTube: title 100, description 5,000, tags 500 in all; more than 60
 *   hashtags and YouTube ignores every one of them; files up to 256 GB or
 *   12 hours (over 15 minutes needs a verified channel).
 * - TikTok Content Posting API: caption 2,200 (UTF-16 units), video up to
 *   4 GB, at least 3 seconds; the longest allowed comes from creator_info
 *   (often 10 minutes), checked again at upload. Vertical is what TikTok
 *   shows full screen; other shapes post with bars.
 * - Instagram and Facebook (metaRules.ts META_LIMITS): Instagram Reels 3 s
 *   to 15 min, caption 2,200; Facebook title 255, a video up to 240
 *   minutes (a Reel's 9:16 and 3 to 90 s depend on the format picked, so
 *   checkFacebook checks those).
 * - LinkedIn (linkedinApi.ts LI_LIMITS): post 3,000, MP4 75 KB to 500 MB,
 *   3 s to 30 min. X (xApi.ts X_LIMITS): MP4/MOV up to 512 MB and 140 s;
 *   the post's length is weighted and per account (280 or longer), so
 *   checkX checks it, not a plain character rule.
 */

export interface TextRule {
  /** The field in the platform's fields object ('title', 'caption'). */
  key: string;
  label: string;
  max: number;
  /** Most hashtags the platform honours in this field (0: no limit). */
  maxHashtags?: number;
  required?: boolean;
}

export interface MediaRule {
  maxBytes: number;
  maxDurationSec: number;
  minDurationSec: number;
  /** Shapes it takes ('9:16'...); empty: any. */
  aspects: string[];
  /** The shape it shows best: other shapes get a note, not an error. */
  bestAspect?: string;
  /** A note for files over this length (YouTube: unverified channels stop at 15 minutes). */
  noteOverSec?: { sec: number; note: string };
}

export interface PlatformRules { text: TextRule[]; media: MediaRule }

export interface MediaFacts { sizeBytes: number; durationSec?: number; aspect: string }

const GB = 1024 ** 3;

export const RULES: Record<PublishPlatform, PlatformRules> = {
  youtube: {
    text: [
      { key: 'title', label: 'Title', max: 100, required: true },
      { key: 'description', label: 'Description', max: 5000, maxHashtags: 60 },
    ],
    media: {
      maxBytes: 256 * GB, maxDurationSec: 12 * 3600, minDurationSec: 1, aspects: [],
      noteOverSec: { sec: 15 * 60, note: 'YouTube takes videos over 15 minutes only from verified channels.' },
    },
  },
  tiktok: {
    text: [{ key: 'caption', label: 'Caption', max: 2200 }],
    media: { maxBytes: 4 * GB, maxDurationSec: 600, minDurationSec: 3, aspects: [], bestAspect: '9:16' },
  },
  instagram: {
    text: [{ key: 'caption', label: 'Caption', max: META_LIMITS.igCaption }],
    media: { maxBytes: META_LIMITS.igMaxBytes, maxDurationSec: META_LIMITS.igReelMaxSec, minDurationSec: META_LIMITS.igReelMinSec, aspects: [] },
  },
  facebook: {
    text: [{ key: 'title', label: 'Title', max: META_LIMITS.fbTitle }, { key: 'description', label: 'Description', max: META_LIMITS.fbDescription }],
    media: { maxBytes: META_LIMITS.fbMaxBytes, maxDurationSec: META_LIMITS.fbVideoMaxSec, minDurationSec: 1, aspects: [] },
  },
  linkedin: {
    text: [{ key: 'commentary', label: 'Post', max: LI_LIMITS.commentary }],
    media: { maxBytes: LI_LIMITS.maxBytes, maxDurationSec: LI_LIMITS.maxSec, minDurationSec: LI_LIMITS.minSec, aspects: [] },
  },
  x: {
    text: [],
    media: { maxBytes: X_LIMITS.maxBytes, maxDurationSec: X_LIMITS.maxSec, minDurationSec: X_LIMITS.minSec, aspects: [] },
  },
};

export const hashtagCount = (text: string): number => (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;

const mb = (bytes: number): string => (bytes >= GB ? `${Math.round(bytes / GB)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);
const mins = (sec: number): string => (sec >= 3600 ? `${sec / 3600} hours` : sec >= 60 ? `${Math.round(sec / 60)} minutes` : `${sec} seconds`);

/** Problems that stop the post (errors) and things worth knowing (notes), in plain words. */
export function mediaProblems(name: string, rule: MediaRule, m: MediaFacts): { errors: string[]; notes: string[] } {
  const errors: string[] = [];
  const notes: string[] = [];
  if (m.sizeBytes > rule.maxBytes) errors.push(`${name} takes files up to ${mb(rule.maxBytes)}; this one is ${mb(m.sizeBytes)}.`);
  const d = m.durationSec;
  if (d !== undefined && d > rule.maxDurationSec) errors.push(`${name} takes videos up to ${mins(rule.maxDurationSec)}; this one is ${mins(Math.round(d))}.`);
  if (d !== undefined && d < rule.minDurationSec) errors.push(`${name} needs a video of at least ${mins(rule.minDurationSec)}.`);
  if (rule.aspects.length && !rule.aspects.includes(m.aspect)) errors.push(`${name} takes ${rule.aspects.join(' or ')} videos; this one is ${m.aspect}.`);
  else if (rule.bestAspect && m.aspect !== rule.bestAspect) notes.push(`${name} shows ${rule.bestAspect} full screen; this ${m.aspect} video gets bars.`);
  if (rule.noteOverSec && d !== undefined && d > rule.noteOverSec.sec) notes.push(rule.noteOverSec.note);
  return { errors, notes };
}

/** Text problems for one platform's fields (length, required, hashtag count). */
export function textProblems(rules: TextRule[], fields: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const r of rules) {
    const v = typeof fields[r.key] === 'string' ? (fields[r.key] as string) : '';
    if (r.required && !v.trim()) out.push(`Give it a ${r.label.toLowerCase()}.`);
    if (v.length > r.max) out.push(`Keep the ${r.label.toLowerCase()} to ${r.max.toLocaleString('en-US')} characters.`);
    if (r.maxHashtags && hashtagCount(v) > r.maxHashtags) out.push(`Use at most ${r.maxHashtags} hashtags in the ${r.label.toLowerCase()}; past that the platform ignores all of them.`);
  }
  return out;
}
