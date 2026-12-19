import type { Checked } from './postRules';

/**
 * What an Instagram or Facebook post may say and which videos fit, checked
 * before anything is queued (no database, no network).
 *
 * Instagram: every video is a Reel. "Reels and feed" (share_to_feed) also
 * shows it in the profile grid and the main feed, cropped to a vertical
 * tile; "Reels only" keeps it to the Reels tab. Reels via the API: 3 s to
 * 15 min, 9:16 fills the screen (other shapes play with bars).
 * Facebook Page: a Reel must be vertical (9:16) and 3 to 90 s; a video
 * (feed) takes any shape up to 240 minutes.
 * Captions: Instagram 2,200 characters, 30 hashtags, 20 @mentions (a
 * caption over those is refused by Instagram, so Cue refuses it first).
 *
 * Limits are from Meta's publishing docs and help pages as of 2026; the ones
 * marked OWNER-CONFIRM were not verified against a live account.
 */

const MB = 1024 * 1024;

export const META_LIMITS = {
  igCaption: 2200,
  igHashtags: 30,
  igMentions: 20,
  igReelMinSec: 3,
  // OWNER-CONFIRM: API Reels allow up to 15 minutes since 2024 (the app allows longer for some accounts).
  igReelMaxSec: 15 * 60,
  // OWNER-CONFIRM: Reels file limit in the content publishing docs.
  igMaxBytes: 300 * MB,
  fbReelMinSec: 3,
  // OWNER-CONFIRM: the Reels API documents 3 to 90 seconds for Page reels.
  fbReelMaxSec: 90,
  // OWNER-CONFIRM: Page video length limit for hosted-file uploads.
  fbVideoMaxSec: 240 * 60,
  // OWNER-CONFIRM: file_url uploads are capped lower than resumable ones.
  fbMaxBytes: 1024 * MB,
  fbTitle: 255,
  // OWNER-CONFIRM: Facebook's post text limit; Meta does not document a separate one for video descriptions.
  fbDescription: 63_206,
} as const;

export type IgPlacement = 'reels_and_feed' | 'reels_only';

export interface InstagramFields {
  caption: string;
  placement: IgPlacement;
  /** Where in the video the cover frame is taken from (seconds); null lets Instagram pick. */
  coverAtSec: number | null;
  /** Set by posts.ts only (aiDisclosure.ts): the platform's AI label field is sent. */
  aiGenerated?: boolean;
  /** Set by posts.ts only (paidPartnership.ts): is_paid_partnership is sent. */
  paidPartnership?: boolean;
}

export type FbFormat = 'reel' | 'video';

export interface FacebookFields {
  format: FbFormat;
  /** Video only (reels have no title). */
  title: string;
  description: string;
  /** Set by posts.ts only (aiDisclosure.ts): the platform's AI label field is sent. */
  aiGenerated?: boolean;
}

/** What the rules need to know about the file. */
export interface MediaFacts { aspect: string; durationSec?: number; size: number }

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export const countHashtags = (text: string): number => (text.match(/(^|[^\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu) ?? []).length;
export const countMentions = (text: string): number => (text.match(/(^|[^\p{L}\p{N}_.])@[A-Za-z0-9_.]+/gu) ?? []).length;

const minutes = (sec: number): string => (sec % 60 === 0 && sec >= 60 ? `${sec / 60} minutes` : `${sec} seconds`);

function lengthErrors(d: number | undefined, min: number, max: number, what: string): string[] {
  if (d === undefined) return [];
  if (d < min) return [`${what} must be at least ${minutes(min)} long.`];
  if (d > max) return [`${what} can be up to ${minutes(max)} long. Pick a shorter clip.`];
  return [];
}

export function checkInstagram(input: unknown, media: MediaFacts): Checked<InstagramFields> {
  const x = rec(input);
  const errors: string[] = [];
  const notes: string[] = [];
  const caption = str(x.caption).trim();
  if (caption.length > META_LIMITS.igCaption) errors.push(`Keep the caption to ${META_LIMITS.igCaption.toLocaleString('en-US')} characters.`);
  if (countHashtags(caption) > META_LIMITS.igHashtags) errors.push(`Instagram allows up to ${META_LIMITS.igHashtags} hashtags.`);
  if (countMentions(caption) > META_LIMITS.igMentions) errors.push(`Instagram allows up to ${META_LIMITS.igMentions} @mentions.`);
  errors.push(...lengthErrors(media.durationSec, META_LIMITS.igReelMinSec, META_LIMITS.igReelMaxSec, 'An Instagram Reel'));
  if (media.size > META_LIMITS.igMaxBytes) errors.push(`Instagram takes files up to ${META_LIMITS.igMaxBytes / MB} MB. Export a smaller file.`);
  const placement: IgPlacement = x.placement === 'reels_only' ? 'reels_only' : 'reels_and_feed';
  if (media.aspect !== '9:16') notes.push('Instagram plays Reels full screen at 9:16; this video will show with bars.');
  if (placement === 'reels_and_feed' && media.aspect === '16:9') notes.push('In the profile grid Instagram crops it to a vertical tile.');
  const at = typeof x.coverAtSec === 'number' && Number.isFinite(x.coverAtSec) ? Math.max(0, x.coverAtSec) : null;
  const coverAtSec = at !== null && media.durationSec !== undefined ? Math.min(at, media.durationSec) : at;
  if (errors.length) return { ok: false, errors };
  return { ok: true, notes, value: { caption, placement, coverAtSec } };
}

export function checkFacebook(input: unknown, media: MediaFacts): Checked<FacebookFields> {
  const x = rec(input);
  const errors: string[] = [];
  const format: FbFormat = x.format === 'reel' ? 'reel' : 'video';
  const title = format === 'video' ? str(x.title).replace(/\s+/g, ' ').trim() : '';
  const description = str(x.description).trim();
  if (title.length > META_LIMITS.fbTitle) errors.push(`Keep the title to ${META_LIMITS.fbTitle} characters.`);
  if (description.length > META_LIMITS.fbDescription) errors.push(`Keep the description to ${META_LIMITS.fbDescription.toLocaleString('en-US')} characters.`);
  if (format === 'reel') {
    if (media.aspect !== '9:16') errors.push('A Facebook Reel must be vertical (9:16). Post it as a video, or pick a vertical clip.');
    errors.push(...lengthErrors(media.durationSec, META_LIMITS.fbReelMinSec, META_LIMITS.fbReelMaxSec, 'A Facebook Reel'));
  } else {
    errors.push(...lengthErrors(media.durationSec, 1, META_LIMITS.fbVideoMaxSec, 'A Facebook video'));
  }
  if (media.size > META_LIMITS.fbMaxBytes) errors.push(`Facebook takes files up to ${META_LIMITS.fbMaxBytes / MB} MB from Cue. Export a smaller file.`);
  if (errors.length) return { ok: false, errors };
  return { ok: true, notes: [], value: { format, title, description } };
}

/** The format the composer starts with: a vertical clip short enough is a Reel, anything else a video. */
export function defaultFbFormat(media: MediaFacts): FbFormat {
  const d = media.durationSec ?? Infinity;
  return media.aspect === '9:16' && d >= META_LIMITS.fbReelMinSec && d <= META_LIMITS.fbReelMaxSec ? 'reel' : 'video';
}
