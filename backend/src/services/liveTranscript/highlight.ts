import mongoose from 'mongoose';
import Marker from '../../models/Marker';
import { LiveTranscriptLine } from '../../models/LiveTranscriptLine';
import { LIVE_HIGHLIGHTS_PER_TAKE } from '../../config/liveInsightLimits';
import { highlightAtMs, highlightLabel } from '../../utils/liveTranscriptRules';
import { socketRef } from '../socketRef';

/**
 * Highlighting a live transcript line (Otter's highlight, Riverside's "Mark
 * clip"): the line becomes a Marker on its take at the line's end, labelled
 * with its words, so the editor's mark strip, chapters and the Clipper's
 * mark hints (services/clipMarkHints.ts) treat it like a mark made with K.
 * Taking the highlight back deletes that Marker. Events go to the crew room
 * only.
 */

export type HighlightResult = { ok: true; markerId: string; atMs: number; takeId: string } | { ok: false; code: 'no-line' | 'full' };

const crewRoom = (sessionId: string) => `studio:${sessionId}:control`;

export async function highlightLine(sessionId: string, lineId: string, userId: string): Promise<HighlightResult> {
  const line = await LiveTranscriptLine.findOne({ sessionId, lineId }).select('takeId startMs endMs text').lean<{ takeId: string; startMs: number; endMs: number; text: string }>();
  if (!line) return { ok: false, code: 'no-line' };
  const existing = await Marker.findOne({ sessionId, lineId }).select('_id atMs').lean<{ _id: mongoose.Types.ObjectId; atMs: number }>();
  if (existing) return { ok: true, markerId: String(existing._id), atMs: existing.atMs, takeId: line.takeId };
  if ((await Marker.countDocuments({ sessionId, takeId: line.takeId })) >= LIVE_HIGHLIGHTS_PER_TAKE) return { ok: false, code: 'full' };
  const atMs = highlightAtMs(line);
  let marker;
  try {
    marker = await Marker.create({ sessionId, takeId: line.takeId, atMs, userId, label: highlightLabel(line.text), lineId });
  } catch (e) {
    // Someone else highlighted it a moment ago (unique index in models/Marker.ts): theirs stands.
    const theirs = (e as { code?: unknown }).code === 11000 ? await Marker.findOne({ sessionId, lineId }).select('_id atMs') : null;
    if (!theirs) throw e;
    return { ok: true, markerId: String(theirs._id), atMs: theirs.atMs, takeId: line.takeId };
  }
  const count = await Marker.countDocuments({ sessionId, takeId: line.takeId });
  const io = socketRef();
  io?.to(crewRoom(sessionId)).emit('marker-added', { sessionId, id: String(marker._id), atMs, by: userId, count });
  io?.to(crewRoom(sessionId)).emit('live-transcript:highlight', { sessionId, lineId, markerId: String(marker._id), on: true });
  return { ok: true, markerId: String(marker._id), atMs, takeId: line.takeId };
}

export async function unhighlightLine(sessionId: string, lineId: string): Promise<boolean> {
  const removed = await Marker.findOneAndDelete({ sessionId, lineId });
  if (!removed) return false;
  const count = await Marker.countDocuments({ sessionId, takeId: removed.takeId });
  const io = socketRef();
  io?.to(crewRoom(sessionId)).emit('marker-removed', { sessionId, id: String(removed._id), count });
  io?.to(crewRoom(sessionId)).emit('live-transcript:highlight', { sessionId, lineId, markerId: String(removed._id), on: false });
  return true;
}

/** Which lines of a take are highlighted: lineId -> marker id. */
export async function highlightsOf(sessionId: string, takeId: string): Promise<Record<string, string>> {
  const rows = await Marker.find({ sessionId, takeId, lineId: { $exists: true } }).select('_id lineId').lean<Array<{ _id: mongoose.Types.ObjectId; lineId: string }>>();
  return Object.fromEntries(rows.map((r) => [r.lineId, String(r._id)]));
}
