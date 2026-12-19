import { request } from '@playwright/test';
import { io, type Socket } from 'socket.io-client';
import { API_URL } from './helpers';

/**
 * Real people in a meeting without a browser each: a guest identity made by the
 * meeting link (POST /api/sessions/join/:token/enter, the join page's own call)
 * and a studio socket that joins the room (`join-studio`), exactly what a
 * browser does. The server's present count (GET /api/sessions/:id/meeting-room
 * `present`, services/stageState.ts presentUserIds) counts them like anyone
 * else, so nothing in production counting is faked. Simulated `lk` publishers
 * have no studio socket, which is why the 25+ quiet start needed this.
 *
 * The join link allows 60 new guest identities an hour per connection
 * (middleware/meetingLimits.ts): run with E2E_RESET_RATE_LIMITS=1.
 */

export interface Seated { userId: string; socket: Socket }

async function enter(token: string, name: string): Promise<{ accessToken: string; sessionId: string }> {
  // Signed out: in the test runner a new request context otherwise carries the project's host cookies,
  // and the host would be "seated" again instead of a new guest identity being made.
  const ctx = await request.newContext({ ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  try {
    const r = await ctx.post(`${API_URL}/api/sessions/join/${token}/enter`, { data: { name } });
    const body = await r.json() as { accessToken?: string; sessionId?: string; waiting?: boolean; message?: string };
    if (r.status() !== 200 || !body.accessToken || !body.sessionId) throw new Error(`could not seat ${name}: ${r.status()} ${body.message ?? JSON.stringify(body)}`);
    return { accessToken: body.accessToken, sessionId: body.sessionId };
  } finally {
    await ctx.dispose();
  }
}

function joinStudio(accessToken: string, sessionId: string, name: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(API_URL, { auth: { token: accessToken }, transports: ['websocket'], rejectUnauthorized: false, reconnection: false });
    const fail = (why: unknown) => { socket.close(); reject(new Error(`${name} could not join the studio: ${String(why)}`)); };
    const timer = setTimeout(() => fail('timed out'), 30_000);
    socket.once('connect_error', fail);
    socket.once('join-error', (e: { error?: string }) => fail(e?.error));
    // The server answers every joiner with the people already there.
    socket.once('existing-participants', () => { clearTimeout(timer); resolve(socket); });
    socket.once('connect', () => socket.emit('join-studio', { studioId: sessionId, userName: name, isMicOn: false, isCameraOn: false }));
  });
}

/** Seats `count` people by the meeting link, one after another, each with a live studio socket. */
export async function seatPeople(token: string, count: number, prefix = 'Seated'): Promise<Seated[]> {
  const out: Seated[] = [];
  for (let n = 1; n <= count; n++) {
    const name = `${prefix} ${n}`;
    const { accessToken, sessionId } = await enter(token, name);
    const socket = await joinStudio(accessToken, sessionId, name);
    const userId = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8') || '{}').userId as string;
    out.push({ userId: userId ?? '', socket });
  }
  return out;
}

/** Everyone seated leaves (their sockets close, so the present count drops at once). */
export function leaveAll(people: Seated[]): void {
  for (const p of people.splice(0)) p.socket.close();
}
