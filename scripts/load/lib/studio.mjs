// Studio socket helpers shared by studio-join.mjs and studio-room.mjs: wait for
// an event, open the studio socket and join, open LiveKit's signalling socket.
import { io } from 'socket.io-client';
import { strEnv } from './runner.mjs';

/** @typedef {import('socket.io-client').Socket} Socket */

export const TIMEOUT_MS = 15_000;

/**
 * Resolves with the first `event` on the socket, or rejects after the timeout.
 * @param {Socket} socket
 * @param {string} event
 * @param {string} [failEvent]
 * @param {number} [timeoutMs]
 * @returns {Promise<unknown>}
 */
export function once(socket, event, failEvent, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off(event, done); reject(new Error(`timeout waiting for ${event}`)); }, timeoutMs);
    /** @param {unknown} data */
    function done(data) { clearTimeout(timer); resolve(data); }
    socket.once(event, done);
    if (failEvent) socket.once(failEvent, () => { clearTimeout(timer); reject(new Error(failEvent)); });
  });
}

/**
 * Resolves with the first `event` whose payload passes `match`.
 * @param {Socket} socket
 * @param {string} event
 * @param {(data: unknown) => boolean} match
 * @param {number} [timeoutMs]
 * @returns {Promise<unknown>}
 */
export function onceWhere(socket, event, match, timeoutMs = TIMEOUT_MS) {
  const p = new Promise((resolve, reject) => {
    /** @param {unknown} data */
    const handler = (data) => { if (match(data)) { clearTimeout(timer); socket.off(event, handler); resolve(data); } };
    const timer = setTimeout(() => { socket.off(event, handler); reject(new Error(`timeout waiting for ${event}`)); }, timeoutMs);
    socket.on(event, handler);
  });
  // Several of these are awaited together; once one fails, the others' later timeouts must not crash the run.
  p.catch(() => undefined);
  return p;
}

/**
 * Opens a socket to the API with the given auth.
 * @param {URL} target
 * @param {Record<string, string>} auth
 * @param {string} [ip] sent as X-Forwarded-For when LOAD_SPOOF_IPS=1
 */
export function openSocket(target, auth, ip) {
  const spoof = strEnv('LOAD_SPOOF_IPS') === '1' && ip;
  return io(target.origin, {
    auth, transports: ['websocket'], reconnection: false, timeout: TIMEOUT_MS,
    rejectUnauthorized: strEnv('LOAD_INSECURE_TLS') !== '1',
    ...(spoof ? { extraHeaders: { 'x-forwarded-for': ip } } : {}),
  });
}

/**
 * Opens the studio socket and joins the room; resolves at the server's answer.
 * @param {URL} target
 * @param {{ token: string, name: string, ip?: string, socket?: Socket }} p
 * @param {string} sessionId
 */
export async function socketJoin(target, p, sessionId) {
  const socket = openSocket(target, { token: p.token }, p.ip);
  p.socket = socket;
  await once(socket, 'connect', 'connect_error');
  const answered = once(socket, 'existing-participants', 'join-error');
  socket.emit('join-studio', { studioId: sessionId, userName: p.name, isMicOn: false, isCameraOn: false });
  await answered;
  return { status: 'joined', ok: true, value: true };
}

/**
 * LiveKit signalling only: opens /rtc with the token and waits for the first answer (the join response).
 * @param {{ lk?: WebSocket }} p
 * @param {string} token LiveKit access token
 * @param {string} wsUrl
 */
export async function livekitSignal(p, token, wsUrl) {
  const url = `${wsUrl.replace(/\/+$/, '')}/rtc?access_token=${encodeURIComponent(token)}&auto_subscribe=1&sdk=js&version=2.19.0&protocol=15&adaptive_stream=0`;
  const ws = new globalThis.WebSocket(url); // built into Node 22+
  ws.binaryType = 'arraybuffer';
  p.lk = ws;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for LiveKit join')), TIMEOUT_MS);
    ws.addEventListener('message', () => { clearTimeout(timer); resolve(true); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('livekit ws error')); }, { once: true });
  });
  return { status: 'joined', ok: true, value: true };
}
