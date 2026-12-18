import mongoose from 'mongoose';
import { MultipartUpload } from '../models/MultipartUpload';
import Session from '../models/Session';
import { Track } from '../models/Track';
import { takeUploadState, type TakeUploadState } from '../utils/uploadNotice';

/**
 * Where each still-processing take of a list really stands (rule: utils/uploadNotice.ts takeUploadState),
 * read from what the upload endpoints already record: the take's segment uploads (MultipartUpload by
 * recordingClientId = Recording.tempRecordingId, updatedAt = last part), the parts declared
 * (Recording.takeParts) and whether the studio is still recording it. Ready and failed takes are skipped.
 * Used by GET /api/projects (Today) and the Library so both say the same thing.
 */

type Id = mongoose.Types.ObjectId;
export interface TakeRow {
  _id: Id; tempRecordingId?: string; sessionId?: Id | null; status?: string; duration?: number; createdAt: Date;
  takeParts?: Record<string, { status?: string; at?: Date; auto?: { lostSec?: number }; upgradedAt?: Date; gaps?: Array<{ fromSec: number; toSec: number }> }>;
  backupCopy?: { used?: Array<{ userId: string; stretches?: Array<{ fromSec: number; toSec: number }>; whole?: boolean }> };
}
/** `clientId`: the take id the recording browser keeps its local copy under (crash journal); `arrived`: something playable came (Keep what arrived). */
export interface TakeUpload { state: TakeUploadState; lastActivityAt: string; clientId: string | null; arrived: boolean }

interface UploadLean { recordingClientId?: string; recordingId?: Id; status: string; updatedAt: Date; parts: number }

async function uploadsOf(rows: TakeRow[]): Promise<UploadLean[]> {
  const clientIds = rows.map((r) => r.tempRecordingId).filter((x): x is string => Boolean(x));
  return MultipartUpload.aggregate<UploadLean>([
    { $match: { $or: [{ recordingClientId: { $in: clientIds } }, { recordingId: { $in: rows.map((r) => r._id) } }] } },
    { $project: { recordingClientId: 1, recordingId: 1, status: 1, updatedAt: 1, parts: { $size: { $ifNull: ['$completedParts', []] } } } },
  ]);
}

/** Upload state per take id, only for takes still processing. */
export async function takeUploadStates(recs: TakeRow[], now = Date.now()): Promise<Map<string, TakeUpload>> {
  const out = new Map<string, TakeUpload>();
  const rows = recs.filter((r) => r.status === 'processing');
  if (!rows.length) return out;
  const [uploads, readyTracks, live] = await Promise.all([
    uploadsOf(rows),
    Track.distinct('recordingId', { recordingId: { $in: rows.map((r) => r._id) }, status: 'ready' }) as Promise<Id[]>,
    Session.find({ _id: { $in: rows.map((r) => r.sessionId).filter(Boolean) }, recordingActive: true }).select('activeRecordingId').lean<Array<{ activeRecordingId?: string }>>(),
  ]);
  const withTrack = new Set(readyTracks.map(String));
  const recordingNow = new Set(live.map((s) => s.activeRecordingId).filter(Boolean));
  for (const r of rows) {
    const mine = uploads.filter((u) => (r.tempRecordingId && u.recordingClientId === r.tempRecordingId) || String(u.recordingId ?? '') === String(r._id));
    const parts = Object.values(r.takeParts ?? {});
    const last = Math.max(+r.createdAt, ...mine.map((u) => +new Date(u.updatedAt)), ...parts.map((p) => (p.at ? +new Date(p.at) : 0)));
    const arrived = (r.duration ?? 0) > 0 || withTrack.has(String(r._id));
    const state = takeUploadState({
      processing: true, lastActivityMs: last, now,
      recording: Boolean(r.tempRecordingId && recordingNow.has(r.tempRecordingId)),
      open: mine.some((u) => u.status !== 'completed' && u.status !== 'aborted'),
      hasMedia: arrived || mine.some((u) => u.parts > 0 || u.status === 'completed'),
      assembling: parts.some((p) => p.status === 'assembling'),
    });
    if (state) out.set(String(r._id), { state, lastActivityAt: new Date(last).toISOString(), clientId: r.tempRecordingId ?? null, arrived });
  }
  return out;
}

/**
 * How a finished take came out when a device left early (services/autoDeclare.ts), in one line on Today and the Library:
 *   backup    the missing stretch came from the server's backup copy ("Safe (backup quality for 0:42)")
 *   missing   no backup either: the stretch is a gap ("Upload didn't finish · 42 sec missing")
 *   upgraded  the device came back and its full recording replaced it
 */
export interface TakeSafety { kind: 'backup' | 'missing' | 'upgraded'; sec: number }

export function takeSafety(r: TakeRow): TakeSafety | undefined {
  const parts = Object.entries(r.takeParts ?? {});
  const auto = parts.filter(([, p]) => p.auto);
  if (auto.length) {
    const used = r.backupCopy?.used ?? [];
    const backupSec = used.filter((u) => auto.some(([id]) => id === u.userId))
      .reduce((n, u) => n + (u.stretches ?? []).reduce((m, s) => m + Math.max(0, s.toSec - s.fromSec), 0), 0);
    if (backupSec > 0) return { kind: 'backup', sec: Math.round(backupSec) };
    const lost = auto.reduce((n, [, p]) => n + (p.auto?.lostSec ?? 0), 0);
    return lost > 0 || r.status === 'error' ? { kind: 'missing', sec: lost } : undefined;
  }
  return parts.some(([, p]) => p.upgradedAt) ? { kind: 'upgraded', sec: 0 } : undefined;
}
