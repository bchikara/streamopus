import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { MultipartUpload } from '../models/MultipartUpload';
import Session from '../models/Session';
import Marker from '../models/Marker';
import { partOwners } from '../utils/takePeople';

/**
 * Which markers belong to a take (security review 2026-12-12). A take id is only unique within its session, and
 * a browser could name another account's take id, so markers are never read by take id alone: a session take's are
 * matched in its own session (as its saved stream chat is), and a take with no session's only among those made by
 * the people with a part in it. Every reader of a take's markers goes through here.
 */

export interface MarkerTake { tempRecordingId?: string | null; sessionId?: unknown; takeParts?: Record<string, unknown> | null }

export function markerFilter(take: MarkerTake | null | undefined): Record<string, unknown> | null {
  if (!take?.tempRecordingId) return null;
  if (take.sessionId) return { takeId: take.tempRecordingId, sessionId: take.sessionId };
  const people = partOwners(take.takeParts);
  return people.length ? { takeId: take.tempRecordingId, userId: { $in: people } } : null;
}

/** The marker filter of a Recording, read from the Recording itself; null when it has none. */
export async function markerFilterOf(recordingId: unknown): Promise<Record<string, unknown> | null> {
  if (!mongoose.Types.ObjectId.isValid(String(recordingId))) return null;
  const rec = await Recording.findById(String(recordingId)).select('tempRecordingId sessionId takeParts').lean<MarkerTake>();
  return markerFilter(rec);
}

/** A take's marks in seconds from its start, in order (empty when it has none). */
export async function takeMarkSeconds(recordingId: unknown): Promise<number[]> {
  const filter = await markerFilterOf(recordingId);
  if (!filter) return [];
  const rows = await Marker.find(filter).sort({ atMs: 1 }).select('atMs').lean<Array<{ atMs: number }>>();
  return rows.map((m) => m.atMs / 1000);
}

/**
 * True when a take id a browser chose for this session is already another session's or account's (the same rule as
 * controllers/takeController.ts looseTakeShared): its segments, its Recording, a running take or its markers are
 * under another session. Starting a take under it would tie this session's marks and parts to that take.
 */
export async function takeIdTakenElsewhere(takeId: string, sessionId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return true;
  const other = { $ne: new mongoose.Types.ObjectId(sessionId) };
  const found = await Promise.all([
    MultipartUpload.exists({ recordingClientId: takeId, sessionId: other }),
    Recording.exists({ tempRecordingId: takeId, sessionId: other }),
    Session.exists({ _id: other, activeRecordingId: takeId }),
    Marker.exists({ takeId, sessionId: other }),
  ]);
  return found.some(Boolean);
}
