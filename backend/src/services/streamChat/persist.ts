import mongoose from 'mongoose';
import { env } from '../../config/env';
import Session from '../../models/Session';
import { StreamChatMessage } from '../../models/StreamChatMessage';
import { logger } from '../../utils/logger';
import type { Removed, StreamChatMessage as ChatMsg } from './types';

/**
 * Saving the stream chat with the take it arrived in (Restream's chat export,
 * docs/setups/04 "persist with the recording-relative timestamp"). Only
 * messages that arrive while a take is recording are kept: chat before or
 * between takes stays in memory and goes with the show. Each kept message
 * gets the take's client id and its time on the take's clock (from the
 * take's start, pauses cut out, so it lines up with the recording the
 * Library and the editor play). The session's recording state is read at
 * most every TAKE_CACHE_MS.
 */

const TAKE_CACHE_MS = 3_000;

export interface TakeClock {
  takeId: string;
  hostId: string;
  startMs: number;
  pauses: Array<{ from: number; to: number }>;
  pausedAt: number | null;
}

/** Where `at` falls on the take's clock, ms; null before the take started. A message during a pause sits where the pause began. */
export function takeOffsetMs(at: number, take: TakeClock): number | null {
  if (at < take.startMs) return null;
  let cut = 0;
  for (const p of take.pauses) {
    if (p.to <= at) cut += p.to - p.from;
    else if (p.from < at) cut += at - p.from;
  }
  if (take.pausedAt !== null && at > take.pausedAt) cut += at - take.pausedAt;
  return Math.max(0, Math.round(at - take.startMs - cut));
}

interface SessionTake {
  userId: mongoose.Types.ObjectId; recordingActive?: boolean; activeRecordingId?: string; recordingStartTime?: Date;
  recordingPausedAt?: Date | null; recordingPauses?: Array<{ from: Date; to: Date }>;
}

const takes = new Map<string, { at: number; take: TakeClock | null }>();

/** The take recording now in this session, or null. */
export async function takeClockOf(sessionId: string, now = Date.now()): Promise<TakeClock | null> {
  const hit = takes.get(sessionId);
  if (hit && now - hit.at < TAKE_CACHE_MS) return hit.take;
  let take: TakeClock | null = null;
  if (mongoose.Types.ObjectId.isValid(sessionId)) {
    const s = await Session.findById(sessionId).select('userId recordingActive activeRecordingId recordingStartTime recordingPausedAt recordingPauses').lean<SessionTake>();
    if (s?.recordingActive && s.activeRecordingId && s.recordingStartTime) {
      take = {
        takeId: s.activeRecordingId, hostId: String(s.userId), startMs: s.recordingStartTime.getTime(), pausedAt: s.recordingPausedAt ? s.recordingPausedAt.getTime() : null,
        pauses: (s.recordingPauses ?? []).map((p) => ({ from: new Date(p.from).getTime(), to: new Date(p.to).getTime() })),
      };
    }
  }
  takes.set(sessionId, { at: now, take });
  return take;
}

/** Where the hub writes: saved batches and the crew's changes to a saved message. Swapped in the checks. */
export interface ChatSink {
  save(sessionId: string, batch: ChatMsg[]): Promise<number>;
  mark(sessionId: string, mid: string, patch: { hidden?: boolean; removed?: Removed }): Promise<void>;
}

const purgeAt = (now: number): Date | undefined => (env.STREAM_CHAT_KEEP_DAYS > 0 ? new Date(now + env.STREAM_CHAT_KEEP_DAYS * 86_400_000) : undefined);

/** Rows for the messages of a batch that fall inside the take now recording. */
export function rowsFor(sessionId: string, batch: ChatMsg[], take: TakeClock, now = Date.now()) {
  const until = purgeAt(now);
  return batch.flatMap((m) => {
    const takeMs = takeOffsetMs(m.at, take);
    if (takeMs === null) return [];
    return [{
      sessionId: new mongoose.Types.ObjectId(sessionId), userId: new mongoose.Types.ObjectId(take.hostId), takeId: take.takeId, takeMs, mid: m.id,
      platform: m.platform, author: m.author, text: m.text, badges: m.badges, at: new Date(m.at), hidden: m.hidden,
      ...(m.highlight ? { highlight: m.highlight } : {}), ...(until ? { purgeAt: until } : {}),
    }];
  });
}

export const mongoSink: ChatSink = {
  async save(sessionId, batch) {
    if (!batch.length) return 0;
    const take = await takeClockOf(sessionId);
    if (!take) return 0;
    const rows = rowsFor(sessionId, batch, take);
    if (!rows.length) return 0;
    try {
      const r = await StreamChatMessage.insertMany(rows, { ordered: false });
      return r.length;
    } catch (error) {
      // A repeat (unique sessionId+mid) is fine: the rest of the batch was written.
      const inserted = (error as { insertedDocs?: unknown[] }).insertedDocs?.length ?? 0;
      if ((error as { code?: number }).code !== 11000) logger.warn('Stream chat not saved', { sessionId, error: (error as Error).message });
      return inserted;
    }
  },
  async mark(sessionId, mid, patch) {
    if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
    await StreamChatMessage.updateOne({ sessionId: new mongoose.Types.ObjectId(sessionId), mid }, { $set: patch });
  },
};

/** The saved chat of one take, in take order. */
export async function takeChat(sessionId: mongoose.Types.ObjectId | string, takeId: string) {
  return StreamChatMessage.find({ sessionId, takeId }).sort({ takeMs: 1, _id: 1 }).select('mid platform author text badges highlight takeMs at hidden removed').lean<SavedChat[]>();
}

export interface SavedChat {
  mid: string; platform: string; author: string; text: string; badges: string[]; highlight?: { kind: string; label: string; amount?: number; currency?: string };
  takeMs: number; at: Date; hidden: boolean; removed?: string;
}

/** Deletes a take's saved chat; returns how many messages went. */
export async function deleteTakeChat(sessionId: mongoose.Types.ObjectId | string, takeId: string): Promise<number> {
  return (await StreamChatMessage.deleteMany({ sessionId, takeId })).deletedCount ?? 0;
}

/** "1:02:03" or "2:03" on the take's clock. */
export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** A CSV cell: quoted, and a leading = + - @ made inert so a spreadsheet never runs it. */
function cell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const CSV_HEADER = ['take_time', 'take_ms', 'sent_at', 'platform', 'author', 'message', 'highlight', 'hidden', 'removed'];

/** The take's chat as CSV (RFC 4180, CRLF), one row per message. */
export function chatCsv(rows: SavedChat[]): string {
  const lines = rows.map((r) => [clock(r.takeMs), String(r.takeMs), new Date(r.at).toISOString(), r.platform, r.author, r.text, r.highlight?.label ?? '', r.hidden ? 'yes' : '', r.removed ?? ''].map(cell).join(','));
  return [CSV_HEADER.join(','), ...lines].join('\r\n') + '\r\n';
}

/** The take's chat as JSON rows (what the Library and the editor read too). */
export const chatJson = (rows: SavedChat[]) => rows.map((r) => ({
  id: r.mid, platform: r.platform, author: r.author, text: r.text, badges: r.badges ?? [], takeMs: r.takeMs, at: new Date(r.at).toISOString(),
  hidden: r.hidden, ...(r.removed ? { removed: r.removed } : {}), ...(r.highlight ? { highlight: { kind: r.highlight.kind, label: r.highlight.label, ...(r.highlight.amount !== undefined ? { amount: r.highlight.amount } : {}), ...(r.highlight.currency ? { currency: r.highlight.currency } : {}) } } : {}),
}));
