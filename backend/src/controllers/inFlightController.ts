import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { MultipartUpload } from '../models/MultipartUpload';
import { Project } from '../models/Project';
import User from '../models/User';
import { logger } from '../utils/logger';

/**
 * GET /api/upload/in-flight — takes that are still uploading in the caller's
 * shows, one row per person per take, so the home can say "Sam 82%" or
 * "Sam's upload stalled" while the take is not yet a Recording.
 *
 * A take's uploads can be one file or many segments; they are grouped by
 * (recordingClientId, userId). Only unfinished groups from the last 7 days
 * are returned. "Stalled" means no part landed for STALL_MS.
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

export const listInFlight = async (req: Request, res: Response): Promise<void> => {
  try {
    const owner = new mongoose.Types.ObjectId(req.user!.userId);
    const shows = await Project.find({ userId: owner }).select('_id name').lean<{ _id: mongoose.Types.ObjectId; name: string }[]>();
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
    const unfinished = [...groups.entries()].filter(([, list]) => list.some((u) => u.status !== 'completed' && u.status !== 'aborted'));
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
