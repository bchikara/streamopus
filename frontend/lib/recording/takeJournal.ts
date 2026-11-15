'use client';

import { logger } from '@/lib/logger';
import type { StreamType } from '@/types/recording';

/**
 * Crash survival for local recordings (S-1 slice 4). Every recorder chunk
 * (a few seconds of media) is written to IndexedDB as it is made, with the
 * segment it belongs to. When a segment's upload succeeds its chunks are
 * deleted, but its record stays until the take settles: the records are the
 * proof that every earlier segment of the take either reached the server or
 * is still here, which is what lets a resumed take continue the numbering
 * (the server never stitches across a gap).
 *
 * After a crash or refresh, the take's run adopts what is left
 * (lib/recording/TakeRun.ts) and uploads it under its original numbers.
 * Everything fails soft: without IndexedDB (private mode, quota) recording
 * works as before, it just does not survive a crash.
 */

export interface JournalSegment {
  /** Unique per segment instance: `${takeId}|${participantId}|${stream}|${index}`. */
  key: string;
  takeId: string;
  participantId: string;
  projectId: string;
  sessionId: string;
  title?: string;
  stream: StreamType;
  index: number;
  startOffsetMs: number;
  mimeType: string;
  /** Wall clock of the first and last chunk, for a duration estimate of a segment cut short. */
  startedAt: number;
  lastChunkAt: number;
  uploaded: boolean;
}

const DB_NAME = 'cue-take-journal';
const SEGMENTS = 'segments';
const CHUNKS = 'chunks';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') { resolve(null); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      const segs = db.createObjectStore(SEGMENTS, { keyPath: 'key' });
      segs.createIndex('take', ['takeId', 'participantId']);
      segs.createIndex('participant', 'participantId');
      db.createObjectStore(CHUNKS, { keyPath: ['key', 'seq'] }).createIndex('segment', 'key');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { logger.warn('[TakeJournal] IndexedDB unavailable; recordings will not survive a crash', { error: String(req.error) }); resolve(null); };
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function all<T>(req: IDBRequest<T[]>): Promise<T[]> {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
}

export const segmentKey = (takeId: string, participantId: string, stream: StreamType, index: number) => `${takeId}|${participantId}|${stream}|${index}`;

async function safely<T>(what: string, fallback: T, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  try {
    const db = await open();
    return db ? await fn(db) : fallback;
  } catch (err) {
    logger.warn(`[TakeJournal] ${what} failed`, { error: String(err) });
    return fallback;
  }
}

export const takeJournal = {
  /** True when chunks are being kept (a resumed take may only continue numbering from a working journal). */
  available: () => safely('open', false, async () => true),

  openSegment: (seg: JournalSegment) => safely('openSegment', undefined, async (db) => {
    const tx = db.transaction(SEGMENTS, 'readwrite');
    tx.objectStore(SEGMENTS).put(seg);
    await done(tx);
  }),

  // Stored as raw bytes, not a Blob: Safari's IndexedDB rejects Blob values (found
  // 2026-11-14 with WebKit: every append failed, so Safari had no crash journal).
  // The bytes are read before the transaction opens: awaiting inside one ends it.
  appendChunk: async (key: string, seq: number, blob: Blob) => {
    const data = await blob.arrayBuffer().catch(() => null);
    if (!data) return;
    return safely('appendChunk', undefined, async (db) => {
    const tx = db.transaction([CHUNKS, SEGMENTS], 'readwrite');
    tx.objectStore(CHUNKS).put({ key, seq, data });
    const segs = tx.objectStore(SEGMENTS);
    const get = segs.get(key);
    get.onsuccess = () => { if (get.result) segs.put({ ...get.result, lastChunkAt: Date.now() }); };
    await done(tx);
    });
  },

  /** The segment reached the server: free its media, keep its record (proof of the numbering). */
  markUploaded: (key: string) => safely('markUploaded', undefined, async (db) => {
    const tx = db.transaction([CHUNKS, SEGMENTS], 'readwrite');
    tx.objectStore(CHUNKS).delete(IDBKeyRange.bound([key, -Infinity], [key, Infinity]));
    const segs = tx.objectStore(SEGMENTS);
    const get = segs.get(key);
    get.onsuccess = () => { if (get.result) segs.put({ ...get.result, uploaded: true }); };
    await done(tx);
  }),

  segmentsOf: (takeId: string, participantId: string) => safely<JournalSegment[]>('segmentsOf', [], async (db) => {
    const segs = await all<JournalSegment>(db.transaction(SEGMENTS).objectStore(SEGMENTS).index('take').getAll([takeId, participantId]));
    return segs.sort((a, b) => a.stream.localeCompare(b.stream) || a.index - b.index);
  }),

  /** Takes of this person with something not yet uploaded, oldest first. */
  pendingTakes: (participantId: string) => safely<string[]>('pendingTakes', [], async (db) => {
    const segs = await all<JournalSegment>(db.transaction(SEGMENTS).objectStore(SEGMENTS).index('participant').getAll(participantId));
    const pending = segs.filter((s) => !s.uploaded).sort((a, b) => a.startedAt - b.startedAt);
    return Array.from(new Set(pending.map((s) => s.takeId)));
  }),

  /** The segment's media, rebuilt from its chunks (a valid file: the first chunk carries the header). */
  readBlob: (seg: JournalSegment) => safely<Blob | null>('readBlob', null, async (db) => {
    // `blob` is how chunks were stored before 2026-11-14; still read so an older journal recovers.
    const chunks = await all<{ seq: number; data?: ArrayBuffer; blob?: Blob }>(db.transaction(CHUNKS).objectStore(CHUNKS).index('segment').getAll(seg.key));
    if (!chunks.length) return null;
    chunks.sort((a, b) => a.seq - b.seq);
    return new Blob(chunks.map((c) => c.data ?? c.blob ?? new ArrayBuffer(0)), { type: seg.mimeType });
  }),

  /** The take settled: forget it entirely. */
  dropTake: (takeId: string, participantId: string) => safely('dropTake', undefined, async (db) => {
    const segs = await all<JournalSegment>(db.transaction(SEGMENTS).objectStore(SEGMENTS).index('take').getAll([takeId, participantId]));
    const tx = db.transaction([CHUNKS, SEGMENTS], 'readwrite');
    segs.forEach((s) => {
      tx.objectStore(CHUNKS).delete(IDBKeyRange.bound([s.key, -Infinity], [s.key, Infinity]));
      tx.objectStore(SEGMENTS).delete(s.key);
    });
    await done(tx);
  }),
};

/**
 * What a run resuming this take may build on, per stream: the next free index,
 * and the segments still to upload. Only when indices 0..n-1 are all on record
 * (uploaded or here); otherwise the numbering cannot be trusted and the stream
 * starts over as before.
 */
export function planResume(segments: JournalSegment[]): Partial<Record<StreamType, { next: number; pending: JournalSegment[] }>> {
  const plan: Partial<Record<StreamType, { next: number; pending: JournalSegment[] }>> = {};
  const byStream = new Map<StreamType, JournalSegment[]>();
  segments.forEach((s) => byStream.set(s.stream, [...(byStream.get(s.stream) ?? []), s]));
  byStream.forEach((segs, stream) => {
    const indices = segs.map((s) => s.index).sort((a, b) => a - b);
    const contiguous = indices.every((v, i) => v === i);
    if (contiguous) plan[stream] = { next: indices.length, pending: segs.filter((s) => !s.uploaded) };
  });
  return plan;
}
