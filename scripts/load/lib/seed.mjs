// Bulk rows for read tests: a "busy creator" per load account, written straight
// into the test database (LOAD_MONGO_URI, same host guard as TARGET), so list
// screens read realistic volumes instead of empty accounts. Only accounts made
// by this run (@load-test.example.com) are touched; every row carries the account's
// own userId and workspace, so deleting the account (DELETE /api/auth/account)
// removes them like any other data.
//
// Per account (defaults, LOAD_SEED_* to change): 3 shows, 20 sessions,
// 2 takes per session with 4 tracks each, 5 suggested clips per take, 40 posts.
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { checkAddress } from './guard.mjs';
import { LOAD_DOMAIN } from './users.mjs';
import { KIT_DIR, intEnv, strEnv } from './runner.mjs';

/** @typedef {import('./users.mjs').LoadUser} LoadUser */
/** @typedef {{ insertMany(docs: object[], o?: object): Promise<unknown>, findOne(q: object): Promise<Record<string, unknown> | null>, deleteMany(q: object): Promise<unknown>, countDocuments(q: object): Promise<number>, find(q: object, o?: object): { toArray(): Promise<Array<Record<string, unknown>>> } }} Coll */
/** @typedef {{ collection(n: string): Coll }} Db */
/** @typedef {Db} SeedDb */
/** @typedef {{ connect(): Promise<unknown>, db(): Db, close(): Promise<void> }} Client */
/** @typedef {{ ObjectId: new (id?: string) => { toHexString(): string } }} Bson */

const req = createRequire(path.join(KIT_DIR, '..', '..', 'backend', 'package.json'));

export const seedShape = () => ({
  shows: intEnv('LOAD_SEED_SHOWS', 3, { min: 1, max: 50 }),
  sessions: intEnv('LOAD_SEED_SESSIONS', 20, { min: 0, max: 500 }),
  takesPerSession: intEnv('LOAD_SEED_TAKES', 2, { min: 0, max: 10 }),
  tracksPerTake: intEnv('LOAD_SEED_TRACKS', 4, { min: 0, max: 16 }),
  clipsPerTake: intEnv('LOAD_SEED_CLIPS', 5, { min: 0, max: 50 }),
  posts: intEnv('LOAD_SEED_POSTS', 40, { min: 0, max: 1000 }),
});

/** Opens the test database after the guard passes. */
export async function openSeedDb() {
  const uri = strEnv('LOAD_MONGO_URI');
  const ok = checkAddress(uri, process.env, { name: 'LOAD_MONGO_URI', protocols: ['mongodb:', 'mongodb+srv:'] });
  if (!ok.ok) throw new Error(ok.reason);
  /** @type {{ MongoClient: new (uri: string) => Client, ObjectId: Bson['ObjectId'] }} */
  const mongodb = req('mongodb');
  const client = new mongodb.MongoClient(uri);
  await client.connect();
  return { client, db: client.db(), ObjectId: mongodb.ObjectId };
}

/**
 * @param {Date} base
 * @param {number} minutesAgo
 */
const ago = (base, minutesAgo) => new Date(base.getTime() - minutesAgo * 60_000);

/**
 * Seeds one account. `showId` is the show made through the API (it carries the workspace).
 * @param {Db} db
 * @param {Bson['ObjectId']} ObjectId
 * @param {LoadUser} u
 * @param {string} showId
 * @param {ReturnType<typeof seedShape>} shape
 */
export async function seedAccount(db, ObjectId, u, showId, shape) {
  if (!u.email.endsWith(`@${LOAD_DOMAIN}`)) throw new Error('seed: only this run\'s load accounts are seeded');
  const show = await db.collection('projects').findOne({ _id: new ObjectId(showId) });
  if (!show) throw new Error(`seed: show ${showId} not found`);
  const userId = new ObjectId(u.userId);
  const workspaceId = show.workspaceId;
  const now = new Date();
  const shows = [show._id, ...Array.from({ length: shape.shows - 1 }, () => new ObjectId())];
  const extraShows = shows.slice(1).map((_id, i) => ({ _id, userId, workspaceId, name: `Load show ${i + 2}`, createdAt: ago(now, i), updatedAt: now, lastViewedAt: now }));
  if (extraShows.length) await db.collection('projects').insertMany(extraShows);
  /** @type {object[]} */ const sessions = [];
  /** @type {object[]} */ const recs = [];
  /** @type {object[]} */ const tracks = [];
  /** @type {object[]} */ const clips = [];
  for (let s = 0; s < shape.sessions; s++) {
    const sid = new ObjectId();
    const projectId = shows[s % shows.length];
    const at = ago(now, s * 600);
    sessions.push({ _id: sid, userId, projectId, workspaceId, name: `Load session ${s}`, kind: 'show', date: at.toISOString().slice(0, 10), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'ended', shareToken: crypto.randomBytes(16).toString('hex'), crew: [], stage: [], createdAt: at, updatedAt: at });
    for (let t = 0; t < shape.takesPerSession; t++) {
      const rid = new ObjectId();
      recs.push({ _id: rid, projectId, sessionId: sid, userId, name: `Take ${t + 1}`, duration: 1800, status: 'ready', audioOnly: false, participants: [], deletedAt: null, createdAt: ago(at, -t * 40), updatedAt: at });
      for (let k = 0; k < shape.tracksPerTake; k++) {
        tracks.push({ recordingId: rid, participantId: userId, sourceId: `cam-${k}`, sourceType: 'camera', sourceName: 'Camera', type: k % 2 ? 'audio' : 'video', url: `load/${rid.toHexString()}/${k}.webm`, s3Key: `load/${rid.toHexString()}/${k}.webm`, size: 50_000_000, codec: 'vp9', bitrate: 5_000_000, duration: 1800, format: 'webm', status: 'ready', createdAt: at, updatedAt: at });
      }
      for (let c = 0; c < shape.clipsPerTake; c++) {
        clips.push({ recordingId: rid, projectId, userId, title: `Moment ${c + 1}`, status: 'suggested', kind: 'moment', startSec: c * 60, endSec: c * 60 + 45, score: 40 + ((c * 13) % 60), createdAt: at, updatedAt: at });
      }
    }
  }
  /** @type {object[]} */ const posts = [];
  const accountId = new ObjectId();
  // Published history only: a seeded post must never be picked up by the publish or results workers.
  const never = new Date(now.getTime() + 365 * 86_400_000);
  for (let p = 0; p < shape.posts; p++) {
    const at = ago(now, p * 720 + 60);
    posts.push({ workspaceId, userId, accountId, platform: p % 2 ? 'tiktok' : 'youtube', accountName: 'Load channel', projectId: shows[0], source: { kind: 'clip', id: new ObjectId(), name: `Clip ${p}` }, scheduledAt: at, status: 'published', progress: 1, notes: [], jobSeq: 0, attempts: 0, metrics: { failures: 0, nextAt: never }, createdAt: at, updatedAt: now, youtube: { title: `Clip ${p}`, description: '', tags: [], privacy: 'private' } });
  }
  const opts = { ordered: false };
  if (sessions.length) await db.collection('sessions').insertMany(sessions, opts);
  if (recs.length) await db.collection('recordings').insertMany(recs, opts);
  if (tracks.length) await db.collection('tracks').insertMany(tracks, opts);
  if (clips.length) await db.collection('clips').insertMany(clips, opts);
  if (posts.length) await db.collection('socialposts').insertMany(posts, opts);
  return { shows: shows.length, sessions: sessions.length, takes: recs.length, tracks: tracks.length, clips: clips.length, posts: posts.length };
}
