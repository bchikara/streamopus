import type { Server } from 'socket.io';
import { readJson, updateJson } from './studioStore';
import { crewView, guestView, modeFor, readPrompter, type PrompterState, type Result } from '../utils/prompterState';

/**
 * The shared teleprompter's state (utils/prompterState.ts) in the studio
 * store, like the next scene and talks, so every server instance and a
 * backend restart agree on it. Who hears what:
 * - the control room (host and producers) gets the whole state;
 * - a guest the script is shared with gets their own projection, and a
 *   'view' guest also sits in studio:<id>:prompter so the host's position
 *   reaches them about ten times a second without asking who they are.
 */

export const PROMPTER_TTL_SECONDS = 6 * 60 * 60;

const keyOf = (sessionId: string) => `studio:prompter:${sessionId}`;
export const prompterRoom = (sessionId: string) => `studio:${sessionId}:prompter`;
const controlRoom = (sessionId: string) => `studio:${sessionId}:control`;
const userOf = (data: unknown): string => String((data as { userId?: string } | undefined)?.userId ?? '');

export async function readPrompterState(sessionId: string): Promise<PrompterState> {
  return readPrompter(await readJson<unknown>(keyOf(sessionId), null), Date.now());
}

/** Read, change and save in one step; nothing is saved when the change is refused. */
export function changePrompter(sessionId: string, change: (s: PrompterState) => Result): Promise<Result> {
  return updateJson<unknown, Result>(keyOf(sessionId), PROMPTER_TTL_SECONDS, null, (raw) => {
    const result = change(readPrompter(raw, Date.now()));
    return { next: result.ok ? result.state : (raw ?? null), result };
  });
}

/** A position report: the crew and the 'view' guests, not the host's prompter that sent it. */
export function emitPrompterPosition(io: Server, sessionId: string, s: PrompterState, exceptSocketId: string): void {
  const now = Date.now();
  io.to(controlRoom(sessionId)).except(exceptSocketId).emit('prompter:state', { sessionId, now, view: crewView(s) });
  io.to(prompterRoom(sessionId)).emit('prompter:state', { sessionId, now, view: { ...guestView(s, ''), mode: 'view' } });
}

/**
 * Everyone who should know: the crew in full, each guest their own view.
 * Guests are moved in or out of the 'view' room as their share changes, and
 * a guest who just lost the script is told once (mode null).
 */
export async function emitPrompter(io: Server, sessionId: string, s: PrompterState): Promise<void> {
  const now = Date.now();
  const control = controlRoom(sessionId);
  io.to(control).emit('prompter:state', { sessionId, now, view: crewView(s) });
  const room = prompterRoom(sessionId);
  const sockets = await io.in(`studio:${sessionId}`).fetchSockets();
  for (const sock of sockets) {
    if (sock.rooms.has(control)) continue;
    const mode = modeFor(s, userOf(sock.data));
    if (mode === 'view') sock.join(room);
    else sock.leave(room);
    sock.emit('prompter:state', { sessionId, now, view: guestView(s, userOf(sock.data)) });
  }
}
