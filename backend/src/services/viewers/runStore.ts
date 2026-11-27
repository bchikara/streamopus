import mongoose from 'mongoose';
import { ViewerStats, type ViewerDest } from '../../models/ViewerStats';
import type { LiveDest, Reading } from '../../utils/viewerStats';

/**
 * Where the collector keeps a stream's viewer numbers. Mongo in the app
 * (models/ViewerStats.ts); an in-memory twin for the checks.
 */

export interface OpenRun { id: string; sessionId: string; hostId: string; startedAt: number; lastReadAt: number | null }

export interface ViewerRunStore {
  create(sessionId: string, hostId: string, startedAt: number): Promise<string>;
  /** Runs of this session that never got their recap. */
  open(sessionId: string): Promise<OpenRun[]>;
  append(id: string, readings: Array<Reading & { d: string }>, dests: LiveDest[], at: number): Promise<void>;
  readings(id: string): Promise<Array<Reading & { d: string }>>;
  finish(id: string, endedAt: number, dests: ViewerDest[]): Promise<void>;
}

const statusOnly = (dests: LiveDest[]): ViewerDest[] => dests.map((d) => ({
  key: d.key, label: d.label, status: d.status, points: [],
  summary: { avg: null, peak: null, peakAt: null, watchSec: null, unique: null },
}));

export const mongoRunStore: ViewerRunStore = {
  async create(sessionId, hostId, startedAt) {
    const doc = await ViewerStats.create({ sessionId, userId: new mongoose.Types.ObjectId(hostId), startedAt: new Date(startedAt), readings: [], dests: [] });
    return String(doc._id);
  },
  async open(sessionId) {
    const rows = await ViewerStats.find({ sessionId, endedAt: { $exists: false } }).select('sessionId userId startedAt lastReadAt')
      .lean<Array<{ _id: unknown; sessionId: string; userId: unknown; startedAt: Date; lastReadAt?: Date }>>();
    return rows.map((r) => ({ id: String(r._id), sessionId: r.sessionId, hostId: String(r.userId), startedAt: new Date(r.startedAt).getTime(), lastReadAt: r.lastReadAt ? new Date(r.lastReadAt).getTime() : null }));
  },
  async append(id, readings, dests, at) {
    await ViewerStats.updateOne({ _id: id }, { $push: { readings: { $each: readings } }, $set: { dests: statusOnly(dests), lastReadAt: new Date(at) } });
  },
  async readings(id) {
    const doc = await ViewerStats.findById(id).select('readings').lean<{ readings?: Array<Reading & { d: string }> }>();
    return doc?.readings ?? [];
  },
  async finish(id, endedAt, dests) {
    await ViewerStats.updateOne({ _id: id }, { $set: { endedAt: new Date(endedAt), dests, readings: [] } });
  },
};

/** For checks. */
export function memoryRunStore(): ViewerRunStore & { rows: Map<string, OpenRun & { readings: Array<Reading & { d: string }>; dests: ViewerDest[]; endedAt?: number }> } {
  const rows = new Map<string, OpenRun & { readings: Array<Reading & { d: string }>; dests: ViewerDest[]; endedAt?: number }>();
  let n = 0;
  return {
    rows,
    async create(sessionId, hostId, startedAt) {
      const id = `run-${++n}`;
      rows.set(id, { id, sessionId, hostId, startedAt, lastReadAt: null, readings: [], dests: [] });
      return id;
    },
    open: async (sessionId) => [...rows.values()].filter((r) => r.sessionId === sessionId && r.endedAt === undefined),
    async append(id, readings, dests, at) {
      const r = rows.get(id);
      if (!r) return;
      r.readings.push(...readings);
      r.dests = statusOnly(dests);
      r.lastReadAt = at;
    },
    readings: async (id) => rows.get(id)?.readings.slice() ?? [],
    async finish(id, endedAt, dests) {
      const r = rows.get(id);
      if (!r) return;
      r.endedAt = endedAt;
      r.dests = dests;
      r.readings = [];
    },
  };
}
