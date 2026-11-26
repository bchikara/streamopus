import { randomUUID } from 'node:crypto';
import { Server, Socket } from 'socket.io';
import User from '../../models/User';
import { logger } from '../../utils/logger';
import { findSessionRole } from '../../services/sessionAccess';
import { broadcastStage } from '../../services/stageState';
import { changeInteract, loadInteract } from '../../services/interactStore';
import { applyInteract, crewOnly, type Applied, interactView, parseInteractAction, type InteractAction, type InteractState } from '../../utils/interactState';
import { allowBurst, type Role } from '../../utils/questions';
import { roleIn, socketUserId } from './access';

/**
 * Polls and Q&A (utils/interactState.ts). Every request names its session;
 * the caller must be in that studio and their role comes from the session's
 * access list (handlers/access.ts). Each socket then gets its own copy
 * (`interact-state`): the crew see everything, a guest only what the room
 * may see. Submissions are rate-limited per person. When what is on the
 * stream changes, the stage state is sent again (at most once a second),
 * which carries the graphic to the stream renderer.
 */

const LIMITS: Record<'ask' | 'vote' | 'crew', { burst: number; windowMs: number; message: string }> = {
  ask: { burst: 3, windowMs: 60_000, message: 'You asked a lot just now. Wait a minute, then ask again.' },
  vote: { burst: 20, windowMs: 10_000, message: 'Slow down a little and try again.' },
  crew: { burst: 40, windowMs: 10_000, message: 'Too many changes at once. Try again in a few seconds.' },
};

const EMIT_DELAY_MS = 150;
const STAGE_DELAY_MS = 1_000;

const stamps = new Map<string, number[]>();

function limitOf(a: InteractAction): keyof typeof LIMITS {
  if (a.type === 'qa:ask') return 'ask';
  if (a.type === 'poll:vote' || a.type === 'qa:upvote') return 'vote';
  return 'crew';
}

/** Per person and session, shared by all their tabs on this server. */
function allowed(sessionId: string, userId: string, kind: keyof typeof LIMITS, now: number): boolean {
  const key = `${sessionId}:${userId}:${kind}`;
  const next = allowBurst(stamps.get(key) ?? [], now, LIMITS[kind].burst, LIMITS[kind].windowMs);
  if (!next) return false;
  stamps.set(key, next);
  if (stamps.size > 5_000) for (const [k, v] of stamps) if (!v.some((t) => now - t < 60_000)) stamps.delete(k);
  return true;
}

/** The name shown on a question or the leaderboard, cached on the socket. */
async function nameOf(socket: Socket, sessionId: string, userId: string): Promise<string> {
  const data = socket.data as { interactNames?: Map<string, string> };
  if (!data.interactNames) data.interactNames = new Map();
  const hit = data.interactNames.get(sessionId);
  if (hit) return hit;
  const access = await findSessionRole(sessionId, userId);
  let name = 'Guest';
  if (access?.role === 'host') name = (await User.findById(userId).select('name').lean())?.name ?? 'Host';
  else name = access?.session.crew?.find((c) => String(c.userId) === userId)?.name ?? 'Guest';
  data.interactNames.set(sessionId, name);
  return name;
}

async function emitTo(io: Server, sessionId: string, state: InteractState): Promise<void> {
  const control = `studio:${sessionId}:control`;
  const sockets = await io.in(`studio:${sessionId}`).fetchSockets();
  for (const s of sockets) {
    const me = String((s.data as { userId?: string }).userId ?? '');
    s.emit('interact-state', { sessionId, ...interactView(state, { me, crew: s.rooms.has(control) }) });
  }
}

const timers = new Map<string, NodeJS.Timeout>();

/** Trailing: a burst of votes becomes one send. */
function later(key: string, ms: number, run: () => Promise<void>): void {
  if (timers.has(key)) return;
  const t = setTimeout(() => {
    timers.delete(key);
    run().catch((error: Error) => logger.error('Interaction push failed', { key, error: error.message }));
  }, ms);
  t.unref?.();
  timers.set(key, t);
}

function pushState(io: Server, sessionId: string): void {
  later(`emit:${sessionId}`, EMIT_DELAY_MS, async () => emitTo(io, sessionId, await loadInteract(sessionId)));
}

function pushStage(io: Server, sessionId: string): void {
  later(`stage:${sessionId}`, STAGE_DELAY_MS, () => broadcastStage(io, sessionId));
}

interface ActPayload { sessionId?: unknown; action?: unknown; clientId?: unknown }

async function onAct(io: Server, socket: Socket, p: ActPayload): Promise<void> {
  const sessionId = typeof p.sessionId === 'string' ? p.sessionId : '';
  const clientId = typeof p.clientId === 'string' ? p.clientId.slice(0, 64) : '';
  const reply = (ok: boolean, message = ''): void => { socket.emit('interact:result', { sessionId, clientId, ok, message }); };
  const userId = socketUserId(socket);
  if (!userId || !sessionId || !socket.rooms.has(`studio:${sessionId}`)) return reply(false, 'Join the studio first.');
  const action = parseInteractAction(p.action);
  if (!action) return reply(false, 'That request was not understood.');
  const role: Role = await roleIn(socket, sessionId);
  if (!role) return reply(false, 'You are not in this session.');
  if (crewOnly(action) && role === 'guest') return reply(false, 'Only the host or a producer can do that.');
  const now = Date.now();
  const kind = limitOf(action);
  if (!allowed(sessionId, userId, kind, now)) return reply(false, LIMITS[kind].message);
  const name = await nameOf(socket, sessionId, userId);
  const out = await changeInteract<Applied>(sessionId, (cur) => {
    const r = applyInteract(cur, action, { role, userId, name, now, newId: () => randomUUID().slice(0, 12) });
    return { next: r.ok ? r.state : cur, result: r };
  });
  if (!out.ok) return reply(false, out.message);
  reply(true);
  pushState(io, sessionId);
  if (out.air) pushStage(io, sessionId);
}

async function onGet(socket: Socket, sessionId: unknown): Promise<void> {
  if (typeof sessionId !== 'string' || !socket.rooms.has(`studio:${sessionId}`)) return;
  const role = await roleIn(socket, sessionId);
  if (!role) return;
  const state = await loadInteract(sessionId);
  const me = socketUserId(socket) ?? '';
  socket.emit('interact-state', { sessionId, ...interactView(state, { me, crew: role !== 'guest' }) });
}

export function registerInteractHandlers(io: Server, socket: Socket): void {
  socket.on('interact:act', (p: ActPayload) => {
    if (!p || typeof p !== 'object') return;
    onAct(io, socket, p).catch((error: Error) => {
      logger.error('interact:act failed', { error: error.message });
      socket.emit('interact:result', { sessionId: p.sessionId, clientId: p.clientId, ok: false, message: 'That did not go through. Try again.' });
    });
  });
  socket.on('interact:get', (p: { sessionId?: unknown } | undefined) => {
    onGet(socket, p?.sessionId).catch((error: Error) => logger.error('interact:get failed', { error: error.message }));
  });
}
