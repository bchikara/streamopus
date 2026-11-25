import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { MultipartUpload } from '../models/MultipartUpload';
import { Project, Recording } from '../models/Project';
import User from '../models/User';
import { logger } from '../utils/logger';
import { workspaceScope } from '../services/workspaceAccess';

/**
 * GET /api/upload/in-flight — takes that are still uploading in the caller's
 * shows, one row per person per take, so the home can say "Sam 82%" or
 * "Sam's upload stalled" while the take is not yet a Recording.
 *
 * A take's uploads can be one file or many segments; they are grouped by
 * (recordingClientId, userId). Only unfinished groups from the last 7 days
 * are returned. "Stalled" means no part landed for STALL_MS.
 *
 * A person whose part of the take is already assembled (Recording
 * takeParts.<userId> ready) is not listed: an unfinished upload left over
 * from before a refresh or crash was superseded (re-sent from the crash
 * journal), and their take is safe.
 */

const STALL_MS = 2 * 60 * 1000;
const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface InFlightRow {
  takeKey: string;
  sessionId: string | null;
  projectId: string;
  showName: string;
  person: string;
  bytesDone: number;
  bytesTotal: number;
  state: 'uploading' | 'stalled' | 'failed';
  lastActivity: string;
}

interface UploadLean {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  sessionId?: mongoose.Types.ObjectId;
  recordingClientId?: string;
  uploadId: string;
  fileSize: number;
  completedParts: { size: number }[];
  status: string;
  updatedAt: Date;
}

/** "<takeId>:<userId>" for every person whose part of these takes is already assembled. */
async function savedParts(firsts: UploadLean[]): Promise<Set<string>> {
  const takeIds = [...new Set(firsts.map((u) => u.recordingClientId).filter((x): x is string => Boolean(x)))];
  if (!takeIds.length) return new Set();
  const recs = await Recording.find({ tempRecordingId: { $in: takeIds } }).select('tempRecordingId takeParts').lean<{ tempRecordingId: string; takeParts?: Record<string, { status?: string }> }[]>();
  const out = new Set<string>();
  recs.forEach((r) => Object.entries(r.takeParts ?? {}).forEach(([userId, part]) => { if (part?.status === 'ready') out.add(`${r.tempRecordingId}:${userId}`); }));
  return out;
}

export const listInFlight = async (req: Request, res: Response): Promise<void> => {
  try {
    const { filter } = await workspaceScope(req.user!.userId);
    const shows = await Project.find(filter).select('_id name').lean<{ _id: mongoose.Types.ObjectId; name: string }[]>();
    if (!shows.length) { res.json({ success: true, takes: [] }); return; }
    const showName = new Map(shows.map((s) => [String(s._id), s.name]));

    const uploads = await MultipartUpload.find({
      projectId: { $in: shows.map((s) => s._id) },
      createdAt: { $gte: new Date(Date.now() - WINDOW_MS) },
    }).select('userId projectId sessionId recordingClientId uploadId fileSize completedParts status updatedAt').lean<UploadLean[]>();

    const groups = new Map<string, UploadLean[]>();
    for (const u of uploads) {
      const key = `${u.recordingClientId ?? u.uploadId}:${String(u.userId)}`;
      groups.set(key, [...(groups.get(key) ?? []), u]);
    }
    const open = [...groups.entries()].filter(([, list]) => list.some((u) => u.status !== 'completed' && u.status !== 'aborted'));
    const saved = await savedParts(open.map(([, list]) => list[0]));
    const unfinished = open.filter(([, list]) => !saved.has(`${list[0].recordingClientId}:${String(list[0].userId)}`));
    const people = await User.find({ _id: { $in: [...new Set(unfinished.map(([, l]) => String(l[0].userId)))] } }).select('_id name').lean<{ _id: mongoose.Types.ObjectId; name: string }[]>();
    const nameOf = new Map(people.map((p) => [String(p._id), p.name]));

    const takes = unfinished.map(([key, list]): InFlightRow => {
      const first = list[0];
      const last = Math.max(...list.map((u) => +new Date(u.updatedAt)));
      const failed = list.some((u) => u.status === 'failed');
      return {
        takeKey: key,
        sessionId: first.sessionId ? String(first.sessionId) : null,
        projectId: String(first.projectId),
        showName: showName.get(String(first.projectId)) ?? 'A show',
        person: nameOf.get(String(first.userId)) ?? 'A guest',
        bytesDone: list.reduce((n, u) => n + u.completedParts.reduce((m, p) => m + (p.size || 0), 0), 0),
        bytesTotal: list.reduce((n, u) => n + (u.fileSize || 0), 0),
        state: failed ? 'failed' : Date.now() - last > STALL_MS ? 'stalled' : 'uploading',
        lastActivity: new Date(last).toISOString(),
      };
    }).sort((a, b) => +new Date(b.lastActivity) - +new Date(a.lastActivity));

    res.json({ success: true, takes });
  } catch (error) {
    logger.error('GET /api/upload/in-flight failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load uploads in progress' });
  }
};
