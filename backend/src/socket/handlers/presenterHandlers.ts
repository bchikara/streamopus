import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import Session from '../../models/Session';
import { logger } from '../../utils/logger';
import { findSessionRole, type SessionRole } from '../../services/sessionAccess';
import { broadcastStage, readStageState } from '../../services/stageState';
import { markPresenterTab, presenterRoom, presenterView } from '../../services/presenterFeed';
import { annotOf, recordOps } from '../../services/annotationStore';
import { notesFor, setNote } from '../../services/slideNotes';
import { sanitizeOps, type AnnotOp } from '../../utils/annotation';
import { deckSrcs, findDeck, mayGrant, maySlide } from '../../utils/presenter';

/**
 * Presenting slides (tracker web-slides P2, web-annotation P3): the presenter
 * window, "Can advance slides" per guest, drawing on the program, and speaker
 * notes. Every request names a session and the server checks the caller's
 * role in it (utils/presenter.ts maySlide); nothing is taken from the payload
 * about who the caller is.
 */

type Ack = (answer: unknown) => void;
const me = (socket: Socket): string | undefined => (socket.data as { userId?: string }).userId;
const ackOf = (cb: unknown): Ack => (typeof cb === 'function' ? (cb as Ack) : () => undefined);
const LAYER_ID = /^[\w-]{1,40}$/;

const PERMIT_TTL_MS = 3_000;
/** Drawing batches arrive ~20 a second; the answer is cached briefly so a revoked presenter stops within seconds. */
async function presenting(socket: Socket, sessionId: unknown): Promise<{ role: SessionRole } | null> {
  if (typeof sessionId !== 'string') return null;
  const data = socket.data as { presenting?: Map<string, { ok: { role: SessionRole } | null; at: number }> };
  data.presenting ??= new Map();
  const hit = data.presenting.get(sessionId);
  if (hit && Date.now() - hit.at < PERMIT_TTL_MS) return hit.ok;
  const access = await findSessionRole(sessionId, me(socket));
  const ok = access && maySlide(access.role, me(socket), (access.session.presenters ?? []).map(String)) ? { role: access.role } : null;
  data.presenting.set(sessionId, { ok, at: Date.now() });
  return ok;
}

/** At most BURST batches, refilled at RATE a second, per socket. */
const RATE = 40;
const BURST = 60;
function allowBatch(socket: Socket): boolean {
  const data = socket.data as { annotBucket?: { tokens: number; at: number } };
  const now = Date.now();
  const b = data.annotBucket ?? { tokens: BURST, at: now };
  b.tokens = Math.min(BURST, b.tokens + ((now - b.at) / 1000) * RATE);
  b.at = now;
  data.annotBucket = b;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

/** Everyone who sees the program draws the batch: the crew's studio (Program view) and the presenter windows (the sender drew it already). Guests' studios show people, not the program. */
export function sendAnnotation(io: Server, socket: Socket | null, sessionId: string, ops: AnnotOp[]): void {
  if (!ops.length) return;
  const target = io.to(`studio:${sessionId}:control`).to(presenterRoom(sessionId));
  (socket ? target.except(socket.id) : target).emit('annotate', { sessionId, ops });
}

function registerWatch(socket: Socket): void {
  socket.on('presenter:watch', async ({ sessionId }: { sessionId?: unknown }, cb?: unknown) => {
    const ack = ackOf(cb);
    try {
      if (typeof sessionId !== 'string') return ack({ ok: false });
      const access = await findSessionRole(sessionId, me(socket));
      if (!access) return ack({ ok: false, reason: 'not-in-session' });
      markPresenterTab(socket, sessionId, access.role);
      const state = await readStageState(sessionId);
      ack({ ok: true, role: access.role, state: state ? presenterView(state, socket.data) : null, annot: annotOf(sessionId) });
    } catch (error) {
      logger.error('presenter:watch failed', { sessionId, error: (error as Error).message });
      ack({ ok: false });
    }
  });
}

function registerGrant(io: Server, socket: Socket): void {
  socket.on('presenter:set', async ({ sessionId, userId, on }: { sessionId?: unknown; userId?: unknown; on?: unknown }) => {
    try {
      if (typeof sessionId !== 'string' || typeof userId !== 'string' || typeof on !== 'boolean' || !mongoose.Types.ObjectId.isValid(userId)) return;
      const access = await findSessionRole(sessionId, me(socket));
      const target = access ? await findSessionRole(sessionId, userId) : null;
      if (!mayGrant(access?.role, target?.role)) return void socket.emit('stage-error', { message: 'Only the host or a producer can choose who presents, and only guests need it.' });
      const id = new mongoose.Types.ObjectId(userId);
      await Session.updateOne({ _id: sessionId }, on ? { $addToSet: { presenters: id } } : { $pull: { presenters: id } });
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('presenter:set failed', { sessionId, error: (error as Error).message });
    }
  });
}

function registerAnnotate(io: Server, socket: Socket): void {
  socket.on('annotate:ops', async ({ sessionId, ops }: { sessionId?: unknown; ops?: unknown }) => {
    try {
      if (typeof sessionId !== 'string' || !allowBatch(socket)) return;
      if (!(await presenting(socket, sessionId))) return void socket.emit('stage-error', { message: 'Only the host, a producer or a presenter can draw on the slides.' });
      const clean = sanitizeOps(ops);
      if (!clean.length) return;
      recordOps(sessionId, clean);
      sendAnnotation(io, socket, sessionId, clean);
    } catch (error) {
      logger.error('annotate:ops failed', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('annotate:get', async ({ sessionId }: { sessionId?: unknown }, cb?: unknown) => {
    const ack = ackOf(cb);
    if (typeof sessionId !== 'string' || !(await findSessionRole(sessionId, me(socket)))) return ack(null);
    ack(annotOf(sessionId));
  });
}

async function deckOf(sessionId: string, layerId: unknown): Promise<string[] | null> {
  if (typeof layerId !== 'string' || !LAYER_ID.test(layerId)) return null;
  const state = await readStageState(sessionId);
  const deck = findDeck(state?.scene?.active, layerId);
  return deck ? deckSrcs(deck) : null;
}

function registerNotes(io: Server, socket: Socket): void {
  socket.on('slides:notes:get', async ({ sessionId, layerId }: { sessionId?: unknown; layerId?: unknown }, cb?: unknown) => {
    const ack = ackOf(cb);
    try {
      if (!(await presenting(socket, sessionId))) return ack({ ok: false });
      const srcs = await deckOf(String(sessionId), layerId);
      ack(srcs ? { ok: true, layerId, notes: await notesFor(srcs) } : { ok: false });
    } catch (error) {
      logger.error('slides:notes:get failed', { sessionId, error: (error as Error).message });
      ack({ ok: false });
    }
  });

  socket.on('slides:notes:set', async ({ sessionId, layerId, index, text }: { sessionId?: unknown; layerId?: unknown; index?: unknown; text?: unknown }, cb?: unknown) => {
    const ack = ackOf(cb);
    try {
      if (!(await presenting(socket, sessionId))) return ack({ ok: false, message: 'Only the host, a producer or a presenter can edit notes.' });
      const srcs = await deckOf(String(sessionId), layerId);
      const src = srcs && typeof index === 'number' && Number.isInteger(index) ? srcs[index] : undefined;
      if (!src) return ack({ ok: false, message: 'That slide is not on air any more.' });
      const saved = await setNote(src, text, me(socket));
      if (saved === null) return ack({ ok: false });
      io.to(presenterRoom(String(sessionId))).except(socket.id).emit('slides:notes', { sessionId, layerId, index, text: saved });
      ack({ ok: true });
    } catch (error) {
      logger.error('slides:notes:set failed', { sessionId, error: (error as Error).message });
      ack({ ok: false });
    }
  });
}

export function registerPresenterHandlers(io: Server, socket: Socket): void {
  registerWatch(socket);
  registerGrant(io, socket);
  registerAnnotate(io, socket);
  registerNotes(io, socket);
}
