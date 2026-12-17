import { CHAT_PEAK_LAG_MS, CHAT_PEAK_MAX, CHAT_PEAK_MIN_MESSAGES, CHAT_PEAK_RATIO, CHAT_PEAK_WINDOW_MS } from '../config/liveInsightLimits';

/**
 * Chat peaks (tracker viral-chat-peaks): stretches of a take where the
 * combined stream chat ran far above the session's usual rate. Twitch's
 * stream summary and StreamElements' chat stats show the same idea as spikes
 * on a chat-rate line: a burst of messages is the audience reacting to
 * something, which makes it a strong hint for a clip.
 *
 * Messages are counted in windows of CHAT_PEAK_WINDOW_MS on the take's clock;
 * a window is a peak when it holds CHAT_PEAK_RATIO times the session's
 * baseline (messages per window over all its recorded chat) and at least
 * CHAT_PEAK_MIN_MESSAGES. Neighbouring peak windows join into one peak. Chat
 * reacts after the moment (stream delay plus typing), so a clip counts a peak
 * that starts inside it or up to CHAT_PEAK_LAG_MS after its end.
 *
 * Pure.
 */

export interface ChatPeak {
  /** Start of the peak on the take's clock (ms). */
  atMs: number;
  /** End of its last window (ms). */
  endMs: number;
  /** Messages in the peak's busiest window. */
  count: number;
  /** The busiest window over the baseline (2 = twice the usual rate). */
  ratio: number;
}

/** Nothing a take holds is longer; a broken length never makes a huge table. */
const MAX_SPAN_MS = 24 * 3600_000;

/** The session's usual messages per window: all its recorded chat over all its recorded time. */
export function baselinePerWindow(messages: number, recordedMs: number, windowMs = CHAT_PEAK_WINDOW_MS): number {
  if (!(messages > 0) || !(recordedMs > 0)) return 0;
  return messages / Math.max(1, recordedMs / windowMs);
}

/** The take's peaks, strongest CHAT_PEAK_MAX, in time order. `takeMs` = each message's place on the take's clock. */
export function detectChatPeaks(takeMs: ReadonlyArray<number>, durationMs: number, baseline: number, windowMs = CHAT_PEAK_WINDOW_MS): ChatPeak[] {
  let span = Math.max(0, durationMs);
  for (const t of takeMs) if (Number.isFinite(t) && t > span) span = t;
  span = Math.min(span, MAX_SPAN_MS);
  const n = Math.ceil(span / windowMs) || 0;
  if (!n || !takeMs.length) return [];
  const counts = new Array<number>(n + 1).fill(0);
  for (const t of takeMs) if (Number.isFinite(t) && t >= 0) { if (t <= span) counts[Math.min(n, Math.floor(t / windowMs))]++; }
  const bar = Math.max(CHAT_PEAK_MIN_MESSAGES, CHAT_PEAK_RATIO * baseline);
  const peaks: ChatPeak[] = [];
  let open: ChatPeak | null = null;
  const ratioOf = (c: number) => Number((baseline > 0 ? c / baseline : c).toFixed(1));
  counts.forEach((c, i) => {
    if (c >= bar) {
      if (open) { open.endMs = (i + 1) * windowMs; if (c > open.count) { open.count = c; open.ratio = ratioOf(c); } }
      else open = { atMs: i * windowMs, endMs: (i + 1) * windowMs, count: c, ratio: ratioOf(c) };
    } else if (open) { peaks.push(open); open = null; }
  });
  if (open) peaks.push(open);
  return peaks.sort((a, b) => b.ratio - a.ratio || a.atMs - b.atMs).slice(0, CHAT_PEAK_MAX).sort((a, b) => a.atMs - b.atMs);
}

/** The strongest peak a clip [startSec, endSec] holds, allowing for chat's lag; null when none. */
export function peakForClip(startSec: number, endSec: number, peaks: ReadonlyArray<ChatPeak>, lagMs = CHAT_PEAK_LAG_MS): ChatPeak | null {
  const from = startSec * 1000;
  const to = endSec * 1000 + lagMs;
  let best: ChatPeak | null = null;
  for (const p of peaks) if (p.atMs >= from && p.atMs <= to && (!best || p.ratio > best.ratio)) best = p;
  return best;
}
