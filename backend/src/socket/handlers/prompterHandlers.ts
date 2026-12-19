import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import User from '../../models/User';
import UserSessionScript from '../../models/UserSessionScript';
import { findSessionRole } from '../../services/sessionAccess';
import { changePrompter, emitPrompter, emitPrompterPosition, prompterRoom, readPrompterState } from '../../services/prompterStore';
import {
  applyCommand, applyDrive, applyReport, applyShare, crewView, guestView, mayReadScript, modeFor,
  normalizeShareTarget, readCommand, readReport, REPORT_GAP_MS, type PrompterState, type Result,
} from '../../utils/prompterState';
import { RECONNECTION_TIMEOUT } from './sharedState';
import { roleIn, socketUserId } from './access';

/**
 * The host's teleprompter, shared (utils/prompterState.ts holds every rule).
 * Events, each checked against the caller's role in that session:
 *   prompter:sync          anyone on the session: their view, now (late join, reconnect)
 *   prompter:share         host: share with one guest or all guests, 'view' | 'control' | 'off'
 *   prompter:drive         producer takes or hands back the host's prompter; host takes it back
 *   prompter:command       the producer running it: play, pause, speed, seek, section
 *   prompter:report        the host's prompter: where it is (throttled here as well)
 *   prompter:script        the host's script, for the crew and guests it is shared with
 *   prompter:script-saved  host: the script changed, readers fetch it again
 */

interface Payload { sessionId?: unknown; [key: string]: unknown }

const refuse = (socket: Socket, sessionId: string, message: string) => socket.emit('prompter:error', { sessionId, message });

function viewFor(s: PrompterState, role: string, userId: string) {
  return role === 'guest' ? guestView(s, userId) : crewView(s);
}

async function onSync(socket: Socket, sessionId: string): Promise<void> {
  const me = socketUserId(socket);
  const role = await roleIn(socket, sessionId);
  if (!me || !role) return;
  const s = await readPrompterState(sessionId);
  if (role === 'guest') {
    if (modeFor(s, me) === 'view') socket.join(prompterRoom(sessionId));
    else socket.leave(prompterRoom(sessionId));
  }
  socket.emit('prompter:state', { sessionId, now: Date.now(), view: viewFor(s, role, me) });
}

async function onShare(io: Server, socket: Socket, sessionId: string, p: Payload): Promise<void> {
  const role = await roleIn(socket, sessionId);
  const target = normalizeShareTarget(p.to);
  if (!target) { refuse(socket, sessionId, 'Choose who to share the script with.'); return; }
  const targetRole = target === 'guests' ? null : (await findSessionRole(sessionId, target))?.role ?? null;
  await apply(io, socket, sessionId, (s) => applyShare(s, role, target, targetRole, p.mode));
}

async function producerName(sessionId: string, userId: string): Promise<string> {
  const found = await findSessionRole(sessionId, userId);
  const crewName = found?.session.crew?.find((c) => String(c.userId) === userId)?.name;
  if (crewName) return crewName;
  const user = await User.findById(userId).select('name').lean();
  return user?.name ?? 'A producer';
}

async function onDrive(io: Server, socket: Socket, sessionId: string, p: Payload): Promise<void> {
  const me = socketUserId(socket);
  const role = await roleIn(socket, sessionId);
  if (!me) return;
  const on = p.on === true;
  const name = on && role === 'producer' ? await producerName(sessionId, me) : '';
  const ok = await apply(io, socket, sessionId, (s) => applyDrive(s, role, me, name, on));
  if (!ok || !on) return;
  const data = socket.data as { prompterDrives?: Set<string> };
  data.prompterDrives = (data.prompterDrives ?? new Set<string>()).add(sessionId);
}

async function onCommand(io: Server, socket: Socket, sessionId: string, p: Payload): Promise<void> {
  const me = socketUserId(socket);
  const role = await roleIn(socket, sessionId);
  const command = readCommand(p.command);
  if (!me || !command) return;
  // A dragged slider: the client sends ten a second at most; anything faster is dropped here.
  const data = socket.data as { prompterCmdAt?: number };
  const now = Date.now();
  if (command.action === 'seek' && now - (data.prompterCmdAt ?? 0) < REPORT_GAP_MS) return;
  data.prompterCmdAt = now;
  await apply(io, socket, sessionId, (s) => applyCommand(s, role, me, command, Date.now()));
}

async function onReport(io: Server, socket: Socket, sessionId: string, p: Payload): Promise<void> {
  const role = await roleIn(socket, sessionId);
  const report = readReport(p);
  if (!report) return;
  const data = socket.data as { prompterReportAt?: number };
  const now = Date.now();
  const result = await changePrompter(sessionId, (s) => applyReport(s, role, report, data.prompterReportAt ?? 0, now));
  if (!result.ok) return;
  data.prompterReportAt = now;
  emitPrompterPosition(io, sessionId, result.state, socket.id);
}

async function onScript(socket: Socket, sessionId: string): Promise<void> {
  const me = socketUserId(socket);
  const found = me ? await findSessionRole(sessionId, me) : null;
  if (!me || !found) return;
  const s = await readPrompterState(sessionId);
  if (!mayReadScript(s, found.role, me)) { refuse(socket, sessionId, 'The host has not shared their script with you.'); return; }
  const doc = await UserSessionScript.findOne({ userId: found.session.userId, sessionId }).select('script').lean();
  socket.emit('prompter:script', { sessionId, html: doc?.script ?? '', rev: s.scriptRev });
}

async function onScriptSaved(io: Server, socket: Socket, sessionId: string): Promise<void> {
  const role = await roleIn(socket, sessionId);
  await apply(io, socket, sessionId, (s) => (role === 'host' ? { ok: true, state: { ...s, scriptRev: s.scriptRev + 1 } } : { ok: false, error: 'Only the host edits the shared script.' }));
}

/** Change, then tell everyone; a refusal goes back to the caller only. */
async function apply(io: Server, socket: Socket, sessionId: string, change: (s: PrompterState) => Result): Promise<boolean> {
  const result = await changePrompter(sessionId, change);
  if (!result.ok) { refuse(socket, sessionId, result.error); return false; }
  await emitPrompter(io, sessionId, result.state);
  return true;
}

/**
 * A producer running the prompter dropped: once they have not come back
 * within the reconnect window, the host gets their prompter back.
 */
function releaseLater(io: Server, socket: Socket): void {
  const me = socketUserId(socket);
  const drives = (socket.data as { prompterDrives?: Set<string> }).prompterDrives;
  if (!me || !drives?.size) return;
  for (const sessionId of drives) {
    setTimeout(() => {
      void (async () => {
        const sockets = await io.in(`studio:${sessionId}`).fetchSockets();
        if (sockets.some((s) => String((s.data as { userId?: string }).userId) === me)) return;
        await apply(io, socket, sessionId, (s) => (s.driverId === me ? { ok: true, state: { ...s, driverId: null, driverName: '' } } : { ok: false, error: 'unchanged' }));
      })().catch((error: Error) => logger.error('prompter release failed', { sessionId, error: error.message }));
    }, RECONNECTION_TIMEOUT);
  }
}

type Handler = (io: Server, socket: Socket, sessionId: string, p: Payload) => Promise<void>;

const HANDLERS: Record<string, Handler> = {
  'prompter:sync': (_io, socket, sessionId) => onSync(socket, sessionId),
  'prompter:share': onShare,
  'prompter:drive': onDrive,
  'prompter:command': onCommand,
  'prompter:report': onReport,
  'prompter:script': (_io, socket, sessionId) => onScript(socket, sessionId),
  'prompter:script-saved': (io, socket, sessionId) => onScriptSaved(io, socket, sessionId),
};

export function registerPrompterHandlers(io: Server, socket: Socket): void {
  for (const [event, handle] of Object.entries(HANDLERS)) {
    socket.on(event, (p: Payload) => {
      if (!p || typeof p.sessionId !== 'string' || !/^[0-9a-f]{24}$/.test(p.sessionId)) return;
      const sessionId = p.sessionId;
      handle(io, socket, sessionId, p).catch((error: Error) => logger.error(`${event} failed`, { sessionId, error: error.message }));
    });
  }
  socket.on('disconnect', () => releaseLater(io, socket));
}
