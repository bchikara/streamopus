import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { StreamChatMessage } from '../models/StreamChatMessage';
import { baselinePerWindow, detectChatPeaks, type ChatPeak } from '../utils/chatPeaks';

/**
 * A take's chat peaks (utils/chatPeaks.ts) from the stream chat saved with it
 * (models/StreamChatMessage.ts; only messages that arrived while the take
 * recorded, on the take's clock). The baseline is the whole session's: all
 * its saved chat over all its takes' length, so a take that was busy from
 * start to end does not hide its peaks behind its own average. Messages the
 * crew removed on the platform are left out (a spam raid is not a moment).
 * Computed on read; nothing new is stored.
 */

/** Messages read per take at most (a very busy four-hour stream stays well under this). */
const MAX_MESSAGES = 100_000;

export interface TakeChatPeaks { peaks: ChatPeak[]; messages: number; baseline: number }

const EMPTY: TakeChatPeaks = { peaks: [], messages: 0, baseline: 0 };

interface TakeRow { sessionId?: mongoose.Types.ObjectId; tempRecordingId?: string; duration?: number }

export async function takeChatPeaks(recordingId: string): Promise<TakeChatPeaks> {
  if (!mongoose.Types.ObjectId.isValid(recordingId)) return EMPTY;
  const take = await Recording.findById(recordingId).select('sessionId tempRecordingId duration').lean<TakeRow>();
  if (!take?.sessionId || !take.tempRecordingId) return EMPTY;
  return peaksOfTake(take.sessionId, take.tempRecordingId, (take.duration ?? 0) * 1000);
}

/** The same from the session and take ids (the take's client id, Recording.tempRecordingId). */
export async function peaksOfTake(sessionId: mongoose.Types.ObjectId, takeId: string, durationMs: number): Promise<TakeChatPeaks> {
  const notRemoved = { removed: { $exists: false } };
  const rows = await StreamChatMessage.find({ sessionId, takeId, ...notRemoved }).select('takeMs').limit(MAX_MESSAGES).lean<Array<{ takeMs: number }>>();
  if (!rows.length) return EMPTY;
  const [sessionMessages, takes] = await Promise.all([
    StreamChatMessage.countDocuments({ sessionId, ...notRemoved }),
    Recording.find({ sessionId, tempRecordingId: { $exists: true } }).select('duration tempRecordingId').lean<Array<{ duration?: number; tempRecordingId?: string }>>(),
  ]);
  // Every take's length, this one at least as long as its last message.
  const lastMs = rows.reduce((m, r) => Math.max(m, r.takeMs), 0);
  const thisMs = Math.max(durationMs, lastMs);
  const otherMs = takes.filter((t) => t.tempRecordingId !== takeId).reduce((s, t) => s + Math.max(0, (t.duration ?? 0) * 1000), 0);
  const baseline = baselinePerWindow(sessionMessages, thisMs + otherMs);
  return { peaks: detectChatPeaks(rows.map((r) => r.takeMs), thisMs, baseline), messages: rows.length, baseline: Number(baseline.toFixed(2)) };
}
