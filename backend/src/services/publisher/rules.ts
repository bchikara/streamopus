import { upcomingSlots, type Slot } from '../social/slots';
import { zonedParts } from '../social/zonedTime';
import type { MediaRule } from '../social/platformLimits';
import { xLength } from '../social/lxRules';
import { comingSoon } from '../../utils/comingSoon';

/**
 * The Publisher worker's decisions as pure functions, so the checks pin them
 * without a database: which clips to draft (score above the threshold, fits
 * the platform, never twice to one account), when each goes (the workspace's
 * posting times, outside quiet hours, under the account's daily and weekly
 * cap), and whether autopilot may approve it. Every answer carries the
 * reason in plain words for the decision log.
 */

/** Most drafts per take and account, so one long take does not fill weeks of the queue. */
export const MAX_DRAFTS_PER_RUN = 3;
const SAME_SLOT_MS = 60_000;

export interface ClipFacts {
  id: string;
  title: string;
  score: number;
  /** Where the score came from: the AI moment read, or the detector (Clip.score). Same 0-100 scale. */
  scoreBy?: 'ai' | 'detector';
  durationSec: number;
  kind?: string;
  status: string;
  reasons: string[];
  hostMarked: boolean;
}

export interface Pick { clip: ClipFacts; why: string }
export interface Skip { clip: ClipFacts; why: string }

/** Words for "why this clip": the score against the threshold and the detector's strongest reasons. */
export function clipReason(c: ClipFacts, threshold: number): string {
  const reasons = c.reasons.slice(0, 2);
  if (c.hostMarked && !reasons.some((r) => /mark/i.test(r))) reasons.unshift('you marked this moment');
  const tail = reasons.length ? `: ${reasons.join(', ')}` : '';
  return `Scored ${Math.round(c.score)} of 100${c.scoreBy === 'ai' ? ' (AI moment score)' : ''}, at or above your ${threshold}${tail}.`;
}

const DRAFTABLE = ['suggested', 'ready', 'rendering', 'error'];

/** The clips worth drafting for one account, best first, and why the others were left. */
export function pickClips(clips: ClipFacts[], o: { threshold: number; media: MediaRule; done: Set<string>; platform: string; max?: number }): { picks: Pick[]; skips: Skip[] } {
  const picks: Pick[] = [];
  const skips: Skip[] = [];
  const sorted = [...clips].sort((a, b) => b.score - a.score);
  for (const c of sorted) {
    if (c.kind === 'audiogram' || !DRAFTABLE.includes(c.status)) continue;
    if (o.done.has(c.id)) { skips.push({ clip: c, why: `Already drafted or posted to this ${o.platform} account; a clip never goes to the same account twice.` }); continue; }
    if (c.score < o.threshold) { skips.push({ clip: c, why: `Scored ${Math.round(c.score)}, under your ${o.threshold}.` }); continue; }
    if (c.durationSec < o.media.minDurationSec || c.durationSec > o.media.maxDurationSec) {
      skips.push({ clip: c, why: `${Math.round(c.durationSec)} s long; ${o.platform} takes ${o.media.minDurationSec} s to ${o.media.maxDurationSec} s.` });
      continue;
    }
    if (picks.length >= (o.max ?? MAX_DRAFTS_PER_RUN)) { skips.push({ clip: c, why: `Only the best ${MAX_DRAFTS_PER_RUN} clips of a take are drafted per account.` }); continue; }
    picks.push({ clip: c, why: clipReason(c, o.threshold) });
  }
  return { picks, skips };
}

export interface Quiet { on: boolean; startMinute: number; endMinute: number }

/** True when the minute of the day is inside quiet hours (which may wrap past midnight). */
export function inQuietHours(minuteOfDay: number, q: Quiet): boolean {
  if (!q.on || q.startMinute === q.endMinute) return false;
  return q.startMinute < q.endMinute
    ? minuteOfDay >= q.startMinute && minuteOfDay < q.endMinute
    : minuteOfDay >= q.startMinute || minuteOfDay < q.endMinute;
}

/** Day number and Monday-based week number of an instant, in a zone. */
export function dayAndWeek(ms: number, tz: string): { day: number; week: number } {
  const p = zonedParts(ms, tz);
  const day = Math.floor(Date.UTC(p.year, p.month - 1, p.day) / 86_400_000);
  // 1970-01-05 (day 4) was a Monday.
  return { day, week: Math.floor((day - 4) / 7) };
}

export interface PlaceInput {
  slots: Slot[];
  timeZone: string;
  now: number;
  quiet: Quiet;
  /** Times any waiting post or open draft of the workspace already holds. */
  taken: number[];
  /** Times this account already posts at (waiting, sending, sent) or has open drafts for. */
  accountTimes: number[];
  dailyCap: number;
  weeklyCap: number;
}

export type Placed = { at: number; why: string } | { at: null; why: string };

const hm = (minute: number): string => `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`;

/** The first posting time that is free, outside quiet hours, and under this account's caps. */
export function placeTime(i: PlaceInput): Placed {
  if (!i.slots.length) return { at: null, why: 'No posting times are set, so it waits for you to pick a time.' };
  if (i.dailyCap <= 0 || i.weeklyCap <= 0) return { at: null, why: 'This account\'s cap is 0 posts, so nothing is placed.' };
  const perDay = new Map<number, number>();
  const perWeek = new Map<number, number>();
  for (const t of i.accountTimes) {
    const k = dayAndWeek(t, i.timeZone);
    perDay.set(k.day, (perDay.get(k.day) ?? 0) + 1);
    perWeek.set(k.week, (perWeek.get(k.week) ?? 0) + 1);
  }
  const passed = { taken: 0, quiet: 0, cap: 0 };
  for (const at of upcomingSlots(i.slots, i.timeZone, i.now)) {
    if (i.taken.some((t) => Math.abs(t - at) < SAME_SLOT_MS)) { passed.taken++; continue; }
    const p = zonedParts(at, i.timeZone);
    if (inQuietHours(p.hour * 60 + p.minute, i.quiet)) { passed.quiet++; continue; }
    const k = dayAndWeek(at, i.timeZone);
    if ((perDay.get(k.day) ?? 0) >= i.dailyCap || (perWeek.get(k.week) ?? 0) >= i.weeklyCap) { passed.cap++; continue; }
    const skipped = [
      passed.taken ? `${passed.taken} taken` : '',
      passed.quiet ? `${passed.quiet} in quiet hours (${hm(i.quiet.startMinute)}-${hm(i.quiet.endMinute)})` : '',
      passed.cap ? `${passed.cap} over the cap of ${i.dailyCap} a day, ${i.weeklyCap} a week` : '',
    ].filter(Boolean);
    return { at, why: `The next free posting time for this account${skipped.length ? `; earlier times skipped: ${skipped.join(', ')}` : ''}.` };
  }
  return { at: null, why: 'Every posting time in the next 120 days is taken, in quiet hours or over the cap.' };
}

export interface AutoInput { mode: string; paused: boolean; score: number; autoThreshold: number; placed: boolean; ready: boolean }

/** Whether autopilot approves a draft itself, and if not, why it waits for a person. */
export function autoVerdict(i: AutoInput): { approve: boolean; why: string } {
  if (i.mode !== 'auto') return { approve: false, why: 'Waiting for your approval (autopilot is off for this account).' };
  if (i.paused) return { approve: false, why: 'Publisher is paused, so autopilot did not approve it.' };
  if (!i.ready) return { approve: false, why: `${comingSoon('Publishing there')} Autopilot did not approve it.` };
  if (!i.placed) return { approve: false, why: 'No free posting time, so autopilot left it for you.' };
  if (i.score < i.autoThreshold) return { approve: false, why: `Scored ${Math.round(i.score)}, under the autopilot bar of ${i.autoThreshold}; waiting for your approval.` };
  return { approve: true, why: `Approved by autopilot: scored ${Math.round(i.score)}, at or above the autopilot bar of ${i.autoThreshold}.` };
}

const STOP = new Set(('about above after again against because been before being below between both could does doing down during each from further have having here hers herself himself into itself just more most myself once only other ought ours over same should some such than that their theirs them then there these they this those through under until very were what when where which while whom with would your yours yourself really think going thing things know like actually people right gonna wanna kind sort mean yeah okay well also said says even still much many little every never always maybe something anything nothing everything someone because though although').split(' '));

/** Up to `max` hashtags from the words said most in the clip (rule-based, no AI). */
export function hashtagsFrom(text: string, max = 3): string[] {
  const counts = new Map<string, number>();
  for (const raw of text.toLowerCase().match(/[\p{L}][\p{L}\p{N}]{4,}/gu) ?? []) {
    if (STOP.has(raw)) continue;
    counts.set(raw, (counts.get(raw) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([w]) => `#${w}`);
}

/** At most `max` characters, cut on a word. */
export function fitText(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.lastIndexOf(' ', max - 1);
  return `${t.slice(0, cut > max * 0.6 ? cut : max - 1).trimEnd()}…`;
}

export interface ClipCopy { title: string; caption: string; hashtags: string[] }

/** Words for a clip without AI: its title, the first sentence said, and hashtags from its words. */
export function ruleCopy(title: string, transcript: string): ClipCopy {
  const sentence = (transcript.match(/[^.!?]+[.!?]?/)?.[0] ?? transcript).trim();
  return { title: fitText(title || sentence || 'New clip', 90), caption: fitText(sentence, 220), hashtags: hashtagsFrom(transcript) };
}

/** Fits the words to X's weighted length (links 23, wide characters 2), cut on a word. */
function fitXText(text: string, limit = 280): string {
  let max = limit;
  let out = fitText(text, max);
  while (xLength(out) > limit && max > 20) { max -= 10; out = fitText(text, max); }
  return out;
}

/**
 * The fields each platform's composer takes, from one clip's words, for every
 * platform with a publish adapter (social/platformRegistry.ts); anything else
 * (Twitch is live only) gets none. Publisher never sends a TikTok post
 * directly: it goes to the inbox. Facebook goes as a video (any shape); X and
 * LinkedIn post as the member.
 */
export function platformFields(platform: string, copy: ClipCopy, o: { madeForKids: boolean }): Record<string, unknown> | null {
  const tags = copy.hashtags.map((h) => h.replace(/^#/, ''));
  const line = copy.hashtags.join(' ');
  if (platform === 'youtube') {
    const description = fitText([copy.caption, line].filter(Boolean).join('\n\n'), 4900).replace(/[<>]/g, '');
    return { title: fitText(copy.title.replace(/[<>]/g, ''), 100), description, tags, categoryId: '22', privacy: 'public', madeForKids: o.madeForKids, thumbnail: true, chapters: false };
  }
  if (platform === 'tiktok') {
    const caption = fitText(`${copy.caption}${line ? ` ${line}` : ''}`, 2200);
    return { caption, mode: 'inbox', privacy: '', disableComment: false, disableDuet: false, disableStitch: false };
  }
  const words = [copy.caption, line].filter(Boolean).join(' ');
  if (platform === 'instagram') return { caption: fitText(words, 2200), placement: 'reels_and_feed', coverAtSec: null };
  if (platform === 'facebook') return { format: 'video', title: fitText(copy.title, 255), description: fitText([copy.caption, line].filter(Boolean).join('\n\n'), 5000) };
  if (platform === 'linkedin') return { commentary: fitText([copy.caption, line].filter(Boolean).join('\n\n'), 3000), title: fitText(copy.title, 200), author: 'member' };
  if (platform === 'x') return { text: fitXText(words), thread: [] };
  return null;
}
