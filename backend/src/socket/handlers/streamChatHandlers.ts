import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { broadcastStage } from '../../services/stageState';
import { takeSocketToken } from '../../services/socketRateLimit';
import { parseStreamChatAction, type StreamChatAction } from '../../services/streamChat/actions';
import { actOnStreamChat, applyCueEvent, leadsStreamChat, onStreamChatStageChange, setStreamChatForward, unwatchStreamChat, watchStreamChat, type ActResult, type Emit } from '../../services/streamChat/registry';
import { parseCueEvent, type CueEvent } from '../../services/streamChat/cueEvents';
import { runsSession, socketUserId } from './access';

/**
 * The combined stream chat (services/streamChat/), host and producers only:
 * `streamchat:watch` opens the session's hub and answers with its snapshot
 * (`streamchat:state`), `streamchat:unwatch` and a disconnect let it close
 * when nobody is left, `streamchat:act` hides, shows on stream, replies or
 * sets the mask, or moderates on the platform (answered with
 * `streamchat:result`). Every request names its session and is checked
 * against the caller's role there; actions share the crew rate limit,
 * replies also the chat one. New messages are pushed by the hub in batches
 * (at most two pushes a second) to the crew room.
 *
 * Several backend instances: an action for a session another instance leads
 * is handed to it with Socket.IO's serverSideEmit (Redis adapter) and its
 * answer comes back; the caller's role was checked here first.
 */

const FORWARD = 'streamchat:act-forward';
const FORWARD_TIMEOUT_MS = 8_000;

interface Forwarded { sessionId: string; action: StreamChatAction }

/** Sends an action to the instance leading the session; null when no instance leads it. */
function forwarder(io: Server) {
  return (sessionId: string, action: StreamChatAction): Promise<ActResult | null> => new Promise((resolve) => {
    try {
      // The Redis adapter waits for every other instance up to its requestsTimeout; ours is the outer bound.
      const t = setTimeout(() => resolve(null), FORWARD_TIMEOUT_MS);
      t.unref?.();
      io.serverSideEmit(FORWARD, { sessionId, action }, (error: Error | null, answers: unknown[]) => {
        clearTimeout(t);
        if (error && !answers?.length) { resolve(null); return; }
        const hit = (answers ?? []).find((x): x is ActResult => Boolean(x) && typeof x === 'object' && typeof (x as { ok?: unknown }).ok === 'boolean');
        resolve(hit ?? null);
      });
    } catch (error) {
      logger.warn('Stream chat action not forwarded', { sessionId, error: (error as Error).message });
      resolve(null);
    }
  });
}

/** Another instance forwarded an action: only the leader answers with a result, the rest with null. */
function onForwarded(io: Server, p: Forwarded, answer: (r: ActResult | null) => void): void {
  const action = parseStreamChatAction(p?.action);
  if (typeof p?.sessionId !== 'string' || !action || !leadsStreamChat(p.sessionId)) { answer(null); return; }
  actOnStreamChat(emitter(io), p.sessionId, action).then(answer).catch((error: Error) => {
    logger.error('Forwarded stream chat action failed', { error: error.message });
    answer({ ok: false, message: 'That did not go through. Try again.' });
  });
}

const FORWARD_CUE = 'streamchat:cue-forward';

/** Sends a watch page line or hide to the instance leading the session; false when none took it. */
function cueForwarder(io: Server) {
  return (sessionId: string, event: CueEvent): Promise<boolean> => new Promise((resolve) => {
    try {
      const t = setTimeout(() => resolve(false), FORWARD_TIMEOUT_MS);
      t.unref?.();
      io.serverSideEmit(FORWARD_CUE, { sessionId, event }, (_error: Error | null, answers: unknown[]) => {
        clearTimeout(t);
        resolve((answers ?? []).some((x) => x === true));
      });
    } catch (error) {
      logger.warn('Watch page chat not forwarded', { sessionId, error: (error as Error).message });
      resolve(false);
    }
  });
}

function onCueForwarded(io: Server, p: { sessionId?: unknown; event?: unknown }, answer: (took: boolean) => void): void {
  const event = parseCueEvent(p?.event);
  if (typeof p?.sessionId !== 'string' || !event || !leadsStreamChat(p.sessionId)) { answer(false); return; }
  applyCueEvent(emitter(io), p.sessionId, event).then(answer).catch((error: Error) => {
    logger.error('Forwarded watch page chat failed', { error: error.message });
    answer(false);
  });
}

const STAGE_DELAY_MS = 500;
const stageTimers = new Map<string, NodeJS.Timeout>();

/** What is on stream changed: one stage push for a burst of changes. */
function pushStage(io: Server, sessionId: string): void {
  if (stageTimers.has(sessionId)) return;
  const t = setTimeout(() => {
    stageTimers.delete(sessionId);
    broadcastStage(io, sessionId).catch((error: Error) => logger.error('Chat highlight stage push failed', { sessionId, error: error.message }));
  }, STAGE_DELAY_MS);
  t.unref?.();
  stageTimers.set(sessionId, t);
}

const emitter = (io: Server): Emit => (room, event, payload) => { io.to(room).emit(event, payload); };

/** In this studio's crew room and its host or a producer. */
async function crewOf(socket: Socket, sessionId: unknown): Promise<string | null> {
  if (typeof sessionId !== 'string' || !socket.rooms.has(`studio:${sessionId}`)) return null;
  return (await runsSession(socket, sessionId)) ? sessionId : null;
}

function watched(socket: Socket): Set<string> {
  const data = socket.data as { streamChat?: Set<string> };
  if (!data.streamChat) data.streamChat = new Set();
  return data.streamChat;
}

async function onWatch(io: Server, socket: Socket, p: { sessionId?: unknown }): Promise<void> {
  const sessionId = await crewOf(socket, p?.sessionId);
  if (!sessionId) return;
  watched(socket).add(sessionId);
  const snap = await watchStreamChat(emitter(io), sessionId, socket.id);
  socket.emit('streamchat:state', { sessionId, ...snap });
}

interface ActPayload { sessionId?: unknown; action?: unknown; clientId?: unknown }

async function onAct(io: Server, socket: Socket, p: ActPayload): Promise<void> {
  const clientId = typeof p.clientId === 'string' ? p.clientId.slice(0, 64) : '';
  const reply = (ok: boolean, message = ''): void => { socket.emit('streamchat:result', { sessionId: p.sessionId, clientId, ok, message }); };
  const sessionId = await crewOf(socket, p.sessionId);
  const userId = socketUserId(socket);
  if (!sessionId || !userId) return reply(false, 'Only the host or a producer can do that.');
  const action = parseStreamChatAction(p.action);
  if (!action) return reply(false, 'That request was not understood.');
  const allowance = await takeSocketToken(action.type === 'reply' ? 'chat' : 'crew', sessionId, userId);
  if (!allowance.ok) return reply(false, allowance.message);
  const out = await actOnStreamChat(emitter(io), sessionId, action);
  if (!out.ok) return reply(false, out.message);
  reply(true);
  if (out.air) pushStage(io, sessionId);
}

/**
 * A process that never leads a stream chat (the worker, which joins the Redis adapter to emit)
 * still answers the forwards at once. The adapter waits for an answer from every server, so
 * without this each watch page line and each Hide waited its 5 s timeout (load test 2026-12-10).
 */
export function answerForwardsAsBystander(io: Server): void {
  io.on(FORWARD, (_p: unknown, answer: unknown) => { if (typeof answer === 'function') answer(null); });
  io.on(FORWARD_CUE, (_p: unknown, answer: unknown) => { if (typeof answer === 'function') answer(false); });
}

let hooked = false;

export function registerStreamChatHandlers(io: Server, socket: Socket): void {
  if (!hooked) {
    hooked = true;
    onStreamChatStageChange((sessionId) => { pushStage(io, sessionId); });
    setStreamChatForward(forwarder(io), cueForwarder(io));
    io.on(FORWARD, (p: Forwarded, answer: (r: ActResult | null) => void) => { if (typeof answer === 'function') onForwarded(io, p, answer); });
    io.on(FORWARD_CUE, (p: { sessionId?: unknown; event?: unknown }, answer: (took: boolean) => void) => { if (typeof answer === 'function') onCueForwarded(io, p, answer); });
  }
  socket.on('streamchat:watch', (p: { sessionId?: unknown }) => {
    onWatch(io, socket, p).catch((error: Error) => logger.error('streamchat:watch failed', { error: error.message }));
  });
  socket.on('streamchat:unwatch', (p: { sessionId?: unknown }) => {
    const id = typeof p?.sessionId === 'string' ? p.sessionId : '';
    if (!id || !watched(socket).delete(id)) return;
    unwatchStreamChat(id, socket.id);
  });
  socket.on('streamchat:act', (p: ActPayload) => {
    if (!p || typeof p !== 'object') return;
    onAct(io, socket, p).catch((error: Error) => {
      logger.error('streamchat:act failed', { error: error.message });
      socket.emit('streamchat:result', { sessionId: p.sessionId, clientId: p.clientId, ok: false, message: 'That did not go through. Try again.' });
    });
  });
  socket.on('disconnect', () => {
    for (const id of watched(socket)) unwatchStreamChat(id, socket.id);
    watched(socket).clear();
  });
}
