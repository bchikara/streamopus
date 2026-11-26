import mongoose from 'mongoose';
import { DataPacket_Kind, RoomServiceClient } from 'livekit-server-sdk';
import { env } from '../config/env';
import Whiteboard from '../models/Whiteboard';
import { logger } from '../utils/logger';
import { emptyState, type BoardDoc, type BoardState, type LogEntry, type Page } from '../utils/whiteboardDoc';
import { hasDrawing, readBoardState } from '../utils/whiteboardLog';
import { readJson, studioStore, updateJson } from './studioStore';

/**
 * Where a session's whiteboard lives while the show runs: one JSON value in
 * the studio store (Redis, services/studioStore.ts, like polls and talks) with
 * the board, its seq, the recent op log and each person's undo history, so
 * every server instance and a restart agree. Saved to Mongo
 * (models/Whiteboard.ts) a little after changes and when the session ends;
 * when the Redis copy has expired, the saved pages come back (history does not).
 *
 * The stream renderer has no Cue account: committed ops reach it as LiveKit
 * data on topic `whiteboard`, coalesced per RELAY_MS, and it fetches the
 * snapshot over REST with its LiveKit token (controllers/whiteboardController.ts).
 */

export const WHITEBOARD_TOPIC = 'whiteboard';
const RELAY_MS = 80;
/** LiveKit's reliable data messages should stay under about 15 KB. */
const MAX_MESSAGE_BYTES = 14_000;
const TTL_SECONDS = 2 * 24 * 60 * 60;
const SAVE_DELAY_MS = 10_000;

const keyOf = (sessionId: string) => `studio:board:${sessionId}`;

async function ensureLoaded(sessionId: string): Promise<void> {
  if (await studioStore().get(keyOf(sessionId))) return;
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
  const saved = await Whiteboard.findOne({ sessionId }).select('pages').lean();
  if (!saved?.pages?.length) return;
  const state = emptyState();
  const pages = saved.pages as Page[];
  await studioStore().set(keyOf(sessionId), JSON.stringify({ ...state, doc: { ...state.doc, pages, page: pages[0].id } }), TTL_SECONDS);
}

export async function loadBoard(sessionId: string): Promise<BoardState> {
  await ensureLoaded(sessionId);
  return readBoardState(await readJson<unknown>(keyOf(sessionId), null));
}

/** Read, change and write with no other change from this process in between. */
export async function changeBoard<R>(sessionId: string, change: (cur: BoardState) => { next: BoardState | null; result: R }): Promise<R> {
  await ensureLoaded(sessionId);
  const result = await updateJson<unknown, R>(keyOf(sessionId), TTL_SECONDS, null, (raw) => change(readBoardState(raw)));
  scheduleSave(sessionId);
  return result;
}

/** The board as clients receive it: no one's undo history. */
export const snapshotOf = (s: BoardState): { doc: BoardDoc; seq: number } => ({ doc: s.doc, seq: s.seq });

/** Whether the board is on the stream and how, for the stage state; null when it is not. */
export async function boardAirOf(sessionId: string): Promise<{ mode: 'full' | 'side' } | null> {
  try {
    const raw = await readJson<unknown>(keyOf(sessionId), null);
    if (!raw) return null;
    const { doc } = readBoardState(raw);
    return doc.open && doc.air !== 'off' ? { mode: doc.air } : null;
  } catch (error) {
    logger.warn('Whiteboard air not read', { sessionId, error: (error as Error).message });
    return null;
  }
}

// To the stream renderer

const pending = new Map<string, LogEntry[]>();
const timers = new Map<string, NodeJS.Timeout>();
let client: RoomServiceClient | null = null;
const rooms = (): RoomServiceClient => {
  client ??= new RoomServiceClient(env.LIVEKIT_WS_URL.replace(/^ws(s?):\/\//, 'http$1://'), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
  return client;
};

/** Entries split into messages under the size limit; one entry too big alone still goes alone (the renderer then refetches on the gap). */
export function chunkEntries(entries: LogEntry[], maxBytes: number = MAX_MESSAGE_BYTES): LogEntry[][] {
  const out: LogEntry[][] = [];
  let cur: LogEntry[] = [];
  let size = 12;
  for (const e of entries) {
    const n = Buffer.byteLength(JSON.stringify(e)) + 1;
    if (cur.length && size + n > maxBytes) { out.push(cur); cur = []; size = 12; }
    cur.push(e);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

async function flush(sessionId: string): Promise<void> {
  timers.delete(sessionId);
  const entries = pending.get(sessionId);
  pending.delete(sessionId);
  if (!entries?.length) return;
  try {
    for (const part of chunkEntries(entries)) {
      await rooms().sendData(sessionId, new TextEncoder().encode(JSON.stringify({ entries: part })), DataPacket_Kind.RELIABLE, { topic: WHITEBOARD_TOPIC });
    }
  } catch (error) {
    // No video room yet: nobody is streaming; a renderer that joins later fetches the snapshot.
    logger.debug('Whiteboard not relayed to the stream', { sessionId, error: (error as Error).message });
  }
}

export function relayEntries(sessionId: string, entries: LogEntry[]): void {
  if (!entries.length) return;
  pending.set(sessionId, [...(pending.get(sessionId) ?? []), ...entries]);
  if (!timers.has(sessionId)) timers.set(sessionId, setTimeout(() => { void flush(sessionId); }, RELAY_MS));
}

// Saved copy

/** Copy the pages to Mongo now (session end). An untouched board is not saved. */
export async function persistBoard(sessionId: string): Promise<void> {
  try {
    if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
    const raw = await readJson<unknown>(keyOf(sessionId), null);
    if (!raw) return;
    const { doc } = readBoardState(raw);
    if (!hasDrawing(doc)) return;
    await Whiteboard.updateOne({ sessionId }, { $set: { pages: doc.pages, savedAt: new Date() } }, { upsert: true });
  } catch (error) {
    logger.error('Saving the whiteboard failed', { sessionId, error: (error as Error).message });
  }
}

const pendingSaves = new Map<string, NodeJS.Timeout>();
function scheduleSave(sessionId: string): void {
  if (pendingSaves.has(sessionId)) return;
  const timer = setTimeout(() => { pendingSaves.delete(sessionId); void persistBoard(sessionId); }, SAVE_DELAY_MS);
  timer.unref?.();
  pendingSaves.set(sessionId, timer);
}

/** The pages for the Library: the live copy while the show runs, else the saved one. Only pages with something drawn. */
export async function boardPages(sessionId: string): Promise<Page[]> {
  const raw = await readJson<unknown>(keyOf(sessionId), null);
  const live = raw ? readBoardState(raw).doc.pages : null;
  const pages = live ?? ((await Whiteboard.findOne({ sessionId }).select('pages').lean())?.pages as Page[] | undefined) ?? [];
  return pages.filter((p) => Array.isArray(p.items) && p.items.length > 0);
}

/** With the session (or the account): the saved copy and the live one. */
export async function deleteBoards(sessionIds: string[]): Promise<void> {
  const ids = sessionIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (!ids.length) return;
  await Whiteboard.deleteMany({ sessionId: { $in: ids } });
  await Promise.all(ids.map((id) => studioStore().del(keyOf(id))));
}
