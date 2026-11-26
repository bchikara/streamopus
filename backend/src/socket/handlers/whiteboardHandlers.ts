import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { findSessionRole } from '../../services/sessionAccess';
import { broadcastStage } from '../../services/stageState';
import { changeBoard, loadBoard, relayEntries, snapshotOf } from '../../services/whiteboardStore';
import { mayDraw, mayOp, sanitizeOps, type BoardOp, type BoardRole, type BoardState, type LogEntry } from '../../utils/whiteboardDoc';
import { commit, historyOf, redo, since, undo } from '../../utils/whiteboardLog';
import { roleIn, socketUserId } from './access';

/**
 * The studio whiteboard (tracker web-whiteboard). Clients send small batches
 * of ops (points are batched every ~50 ms); the server checks each against the
 * caller's role in that session (utils/whiteboardDoc.ts mayOp), commits them
 * in order with the next seq (utils/whiteboardLog.ts), and sends the entries
 * to everyone in the studio, the sender included (that is how a sender learns
 * the seq of its own change), and on to the stream renderer.
 */

type Ack = (answer: unknown) => void;
const ackOf = (cb: unknown): Ack => (typeof cb === 'function' ? (cb as Ack) : () => undefined);
const CID = /^[\w-]{1,32}$/;
const STAGE_OPS: readonly string[] = ['open', 'air'];

/** At most BURST batches, refilled at RATE a second, per socket. */
const RATE = 30;
const BURST = 60;
function allowBatch(socket: Socket): boolean {
  const data = socket.data as { boardBucket?: { tokens: number; at: number } };
  const now = Date.now();
  const b = data.boardBucket ?? { tokens: BURST, at: now };
  b.tokens = Math.min(BURST, b.tokens + ((now - b.at) / 1000) * RATE);
  b.at = now;
  data.boardBucket = b;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

function publish(io: Server, sessionId: string, entries: LogEntry[]): void {
  if (!entries.length) return;
  io.to(`studio:${sessionId}`).emit('board', { sessionId, entries });
  relayEntries(sessionId, entries);
  if (entries.some((e) => STAGE_OPS.includes(e.op.t))) void broadcastStage(io, sessionId);
}

/** Envelopes [{cid, op}] from a client: each op cleaned on its own, its cid kept. */
function readEnvelopes(raw: unknown, by: string): Array<{ cid: string; op: BoardOp }> {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 40).flatMap((e: unknown) => {
    const env = e as { cid?: unknown; op?: unknown } | null;
    if (!env || typeof env.cid !== 'string' || !CID.test(env.cid)) return [];
    const [op] = sanitizeOps([env.op], by);
    return op ? [{ cid: env.cid, op }] : [];
  });
}

/** Only crew name who may draw, and only a guest of this session. */
async function drawerTargetOk(sessionId: string, op: BoardOp): Promise<boolean> {
  if (op.t !== 'drawer') return true;
  const target = await findSessionRole(sessionId, op.user);
  return target?.role === 'guest';
}

async function commitBatch(sessionId: string, role: BoardRole, me: string, envs: Array<{ cid: string; op: BoardOp }>): Promise<{ entries: LogEntry[]; refused: string[]; state: BoardState | null }> {
  const allowed: typeof envs = [];
  const refused: string[] = [];
  for (const e of envs) {
    if (await drawerTargetOk(sessionId, e.op)) allowed.push(e);
    else refused.push(e.cid);
  }
  return changeBoard(sessionId, (cur) => {
    let state = cur;
    const entries: LogEntry[] = [];
    for (const { cid, op } of allowed) {
      if (!mayOp(role, me, state.doc, op)) { refused.push(cid); continue; }
      const done = commit(state, me, cid, op);
      if (done) { state = done.state; entries.push(done.entry); }
    }
    return { next: entries.length ? state : cur, result: { entries, refused, state } };
  });
}

function registerOps(io: Server, socket: Socket): void {
  socket.on('board:ops', async ({ sessionId, ops }: { sessionId?: unknown; ops?: unknown }) => {
    try {
      const me = socketUserId(socket);
      const role = await roleIn(socket, sessionId);
      if (typeof sessionId !== 'string' || !me || !role || !allowBatch(socket)) return;
      const envs = readEnvelopes(ops, me);
      if (!envs.length) return;
      const { entries, refused, state } = await commitBatch(sessionId, role, me, envs);
      publish(io, sessionId, entries);
      if (refused.length) socket.emit('board:refused', { sessionId, cids: refused, message: 'Only the host, a producer or someone the host lets draw can change the whiteboard.' });
      if (state && entries.some((e) => e.by === me)) socket.emit('board:history', { sessionId, ...historyOf(state, me) });
    } catch (error) {
      logger.error('board:ops failed', { sessionId, error: (error as Error).message });
    }
  });
}

function registerHistory(io: Server, socket: Socket): void {
  const run = (kind: 'undo' | 'redo') => async ({ sessionId, cid }: { sessionId?: unknown; cid?: unknown }, cb?: unknown) => {
    const ack = ackOf(cb);
    try {
      const me = socketUserId(socket);
      const role = await roleIn(socket, sessionId);
      if (typeof sessionId !== 'string' || !me || !role || !allowBatch(socket)) return ack({ ok: false });
      const id = typeof cid === 'string' && CID.test(cid) ? cid : `${kind}-${Date.now().toString(36)}`;
      const { entry, history } = await changeBoard(sessionId, (cur) => {
        // Taking back your own change is a change: only someone who may draw now can do it.
        if (!mayDraw(role, me, cur.doc.drawers)) return { next: cur, result: { entry: null, history: historyOf(cur, me) } };
        const done = (kind === 'undo' ? undo : redo)(cur, me, id);
        return { next: done ? done.state : cur, result: { entry: done?.entry ?? null, history: historyOf(done?.state ?? cur, me) } };
      });
      if (entry) publish(io, sessionId, [entry]);
      ack({ ok: Boolean(entry), ...history });
    } catch (error) {
      logger.error(`board:${kind} failed`, { sessionId, error: (error as Error).message });
      ack({ ok: false });
    }
  };
  socket.on('board:undo', run('undo'));
  socket.on('board:redo', run('redo'));
}

function registerGet(socket: Socket): void {
  socket.on('board:get', async ({ sessionId, after }: { sessionId?: unknown; after?: unknown }, cb?: unknown) => {
    const ack = ackOf(cb);
    try {
      const me = socketUserId(socket);
      if (typeof sessionId !== 'string' || !me || !(await roleIn(socket, sessionId))) return ack({ ok: false });
      const state = await loadBoard(sessionId);
      // A client that missed a few entries gets just those, while the log still reaches back.
      const entries = typeof after === 'number' && Number.isInteger(after) ? since(state, after) : null;
      if (entries) return ack({ ok: true, entries, ...historyOf(state, me) });
      ack({ ok: true, ...snapshotOf(state), ...historyOf(state, me) });
    } catch (error) {
      logger.error('board:get failed', { sessionId, error: (error as Error).message });
      ack({ ok: false });
    }
  });
}

export function registerWhiteboardHandlers(io: Server, socket: Socket): void {
  registerGet(socket);
  registerOps(io, socket);
  registerHistory(io, socket);
}
