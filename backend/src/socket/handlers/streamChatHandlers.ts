import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { broadcastStage } from '../../services/stageState';
import { takeSocketToken } from '../../services/socketRateLimit';
import { parseStreamChatAction } from '../../services/streamChat/actions';
import { actOnStreamChat, onStreamChatStageChange, unwatchStreamChat, watchStreamChat, type Emit } from '../../services/streamChat/registry';
import { runsSession, socketUserId } from './access';

/**
 * The combined stream chat (services/streamChat/), host and producers only:
 * `streamchat:watch` opens the session's hub and answers with its snapshot
 * (`streamchat:state`), `streamchat:unwatch` and a disconnect let it close
 * when nobody is left, `streamchat:act` hides, shows on stream, replies or
 * sets the mask (answered with `streamchat:result`). Every request names its
 * session and is checked against the caller's role there; actions share the
 * crew rate limit, replies also the chat one. New messages are pushed by the
 * hub in batches (at most two pushes a second) to the crew room.
 */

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

let hooked = false;

export function registerStreamChatHandlers(io: Server, socket: Socket): void {
  if (!hooked) { hooked = true; onStreamChatStageChange((sessionId) => { pushStage(io, sessionId); }); }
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
