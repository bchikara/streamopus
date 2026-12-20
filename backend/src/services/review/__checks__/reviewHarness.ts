/**
 * Shared by the review link checks (live push, password, download, internal
 * comments, activity, version stack, annotations): env for a check, its own
 * redis-server and database, a seeded show (owner, an outsider, a take, an
 * edit with two finished exports), the real comment/share/review routes on
 * an Express app, and a Socket.IO server on the same port wired like
 * services/socketService.ts for review-link and signed-in sockets.
 * Not a check itself.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import mongoose from 'mongoose';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { check, request, throwawayRedis, type Answer } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.R2_ENDPOINT = 'https://r2.example.test';
process.env.R2_ACCESS_KEY_ID = 'check';
process.env.R2_SECRET_ACCESS_KEY = 'check';
process.env.R2_BUCKET_NAME ??= 'check-bucket';
process.env.EMAIL_MODE = 'outbox';
process.env.ANTHROPIC_API_KEY = '';

export { check };
const oid = () => new mongoose.Types.ObjectId();
export const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface Fixture {
  owner: string; outsider: string; ownerToken: string; outsiderToken: string;
  project: mongoose.Types.ObjectId; recording: string; edit: string; oldExport: string; newExport: string;
}

const DOC = { v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: 30 }], people: {}, layouts: [], overlays: [], sounds: [], captions: { on: false, style: 'clean' }, audio: { loudness: '-16' } };

async function seed(): Promise<Fixture> {
  const User = (await import('../../../models/User')).default;
  const { Project, Recording, Edit, Export } = await import('../../../models/Project');
  const { Track } = await import('../../../models/Track');
  const { generateAccessToken } = await import('../../../utils/jwt');
  const [owner, outsider] = [oid(), oid()];
  await User.collection.insertMany([
    { _id: owner, name: 'Olive Owner', email: 'olive@example.test', tokenVersion: 0, provider: 'local' },
    { _id: outsider, name: 'Otto Outside', email: 'otto@example.test', tokenVersion: 0, provider: 'local' },
  ]);
  const project = oid(), recording = oid(), edit = oid(), oldExport = oid(), newExport = oid();
  await Project.collection.insertOne({ _id: project, userId: owner, name: 'Show' });
  await Recording.collection.insertOne({ _id: recording, projectId: project, name: 'Take one', duration: 60, status: 'ready' });
  await Track.collection.insertOne({ _id: oid(), recordingId: recording, type: 'video', sourceType: 'camera', status: 'ready', duration: 60, hasAudio: true, s3Key: 'tracks/cam.webm', createdAt: new Date() });
  await Edit.collection.insertOne({ _id: edit, projectId: project, recordingId: recording, userId: owner, name: 'Cut', timeline: DOC, rev: 1, duration: 30, updatedAt: new Date() });
  const row = (id: mongoose.Types.ObjectId, name: string, at: Date) => ({
    _id: id, projectId: project, recordingId: recording, editId: edit, userId: owner, name, status: 'ready', kind: 'video', doc: DOC,
    durationSec: 30, files: [{ key: `exports/${String(id)}.mp4`, contentType: 'video/mp4', size: 1000 }], createdAt: at, updatedAt: at,
  });
  await Export.collection.insertMany([row(oldExport, 'Cut v1', new Date(Date.now() - 3600_000)), row(newExport, 'Cut v2', new Date())]);
  const users = await User.find({ _id: { $in: [owner, outsider] } });
  const tok = (id: mongoose.Types.ObjectId) => generateAccessToken(users.find((u) => String(u._id) === String(id)) as InstanceType<typeof User>);
  return { owner: String(owner), outsider: String(outsider), ownerToken: tok(owner), outsiderToken: tok(outsider), project, recording: String(recording), edit: String(edit), oldExport: String(oldExport), newExport: String(newExport) };
}

async function serve(): Promise<{ port: number; close: () => void }> {
  const express = (await import('express')).default;
  const cookieParser = (await import('cookie-parser')).default;
  const { Server } = await import('socket.io');
  const { setSocketRef } = await import('../../socketRef');
  const { verifyAccessToken } = await import('../../../utils/jwt');
  const { authReviewSocket, joinReviewSocket, reviewTokenOf } = await import('../../../socket/reviewSocket');
  const { registerCommentWatchHandlers } = await import('../../../socket/handlers/commentWatchHandlers');
  const { guardPayloads } = await import('../../../socket/payloadGuard');
  const app = express();
  // Checks pose as different networks with X-Forwarded-For (call's `ip`).
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());
  app.use('/api/comments', (await import('../../../routes/commentRoutes')).default);
  app.use('/api/shares', (await import('../../../routes/shareRoutes')).default);
  app.use('/api/review', (await import('../../../routes/reviewRoutes')).default);
  const server = http.createServer(app);
  const io = new Server(server);
  io.use(async (socket, next) => {
    const review = reviewTokenOf(socket);
    if (review !== null) { const refused = await authReviewSocket(socket, review); return refused ? next(refused) : next(); }
    try { socket.data.userId = verifyAccessToken(String((socket.handshake.auth as { token?: unknown }).token)).userId; next(); } catch { next(new Error('Authentication required')); }
  });
  io.on('connection', (socket) => {
    if (joinReviewSocket(io, socket)) return;
    guardPayloads(socket);
    registerCommentWatchHandlers(io, socket);
  });
  setSocketRef(io);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ port: (server.address() as AddressInfo).port, close: () => { void io.close(); server.close(); } }));
  });
}

export interface Harness { f: Fixture; port: number; done: () => Promise<void>; stopRedis: () => void }

export async function startReview(name: string): Promise<Harness> {
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb(name);
  const f = await seed();
  const { port, close } = await serve();
  return { f, port, done: async () => { close(); await closeCheckDb(); redis.kill(); }, stopRedis: () => { redis.kill(); } };
}

/** A REST call; `as` signs in with that token, `key` is a reviewer's browser key, `cookie` any cookies, `ip` the caller's address. */
export function call(port: number, method: string, path: string, opts: { as?: string; key?: string; cookie?: string; body?: unknown; ip?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.as) headers.Authorization = `Bearer ${opts.as}`;
  if (opts.key) headers['X-Reviewer-Key'] = opts.key;
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.ip) headers['X-Forwarded-For'] = opts.ip;
  return request(port, method, path, { headers, body: opts.body });
}

export interface Listener { socket: ClientSocket; got: Array<{ event: string; data: unknown }>; error: string | null }

/** A socket: `{ review: token }` for a review page, `{ token }` for a signed-in page. Resolves connected or refused. */
export function listen(port: number, auth: Record<string, string>, cookie?: string): Promise<Listener> {
  const socket = connect(`http://127.0.0.1:${port}`, { auth, transports: ['websocket'], forceNew: true, reconnection: false, ...(cookie ? { extraHeaders: { Cookie: cookie } } : {}) });
  const l: Listener = { socket, got: [], error: null };
  socket.onAny((event: string, data: unknown) => { l.got.push({ event, data }); });
  return new Promise((resolve) => {
    socket.on('connect', () => resolve(l));
    socket.on('connect_error', (e: Error) => { l.error = e.message; resolve(l); });
  });
}

export const watch = (l: Listener, ref: Record<string, string>): Promise<Record<string, unknown>> =>
  new Promise((resolve) => l.socket.emit('comments:watch', ref, (a: Record<string, unknown>) => resolve(a)));

export const seen = (l: Listener, event: string): Array<Record<string, unknown>> => l.got.filter((g) => g.event === event).map((g) => (g.data ?? {}) as Record<string, unknown>);

/** Makes a review link as the owner; returns its token (from the URL) and id. */
export async function makeLink(h: Harness, body: Record<string, unknown>): Promise<{ id: string; token: string; share: Record<string, unknown> }> {
  const r = await call(h.port, 'POST', '/api/shares', { as: h.f.ownerToken, body });
  const share = (r.body.share ?? {}) as Record<string, unknown>;
  const url = String(share.url ?? '');
  return { id: String(share.id ?? ''), token: url.slice(url.lastIndexOf('/') + 1), share };
}
