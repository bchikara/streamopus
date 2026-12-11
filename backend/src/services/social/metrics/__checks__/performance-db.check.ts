/**
 * Content performance through the real routes (GET /api/social/performance,
 * /performance.csv), a real Mongo and a throwaway Redis: rows from the
 * readings the sweep stores, the range, per-show names, workspace scope
 * (another workspace's posts never show), viewers read but cannot download,
 * editors download a formula-safe CSV.
 *
 *   run:   npx tsx src/services/social/metrics/__checks__/performance-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server) and redis-server (a throwaway one).
 */
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { check, finish, freePort, request, throwawayRedis, type Answer } from '../../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../../utils/__checks__/checkDb';

process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

type Id = mongoose.Types.ObjectId;
let port = 0;
const call = (p: string, token: string): Promise<Answer> => request(port, 'GET', p, { headers: { Connection: 'close', Authorization: `Bearer ${token}` } });
const day = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function seed(): Promise<{ owner: string; viewer: string; outsider: string; ws: Id }> {
  const User = (await import('../../../../models/User')).default;
  const { Workspace } = await import('../../../../models/Workspace');
  const { Project } = await import('../../../../models/Project');
  const { SocialPost } = await import('../../../../models/SocialPost');
  const { PostMetricSnapshot } = await import('../../../../models/PostMetrics');
  const { Clip } = await import('../../../../models/Clip');
  const { generateAccessToken } = await import('../../../../utils/jwt');
  const mk = (email: string) => User.create({ email, name: email.split('@')[0], password: 'CheckPass123!', provider: 'local', emailVerified: true });
  const [o, v, x] = await Promise.all([mk('own@example.test'), mk('view@example.test'), mk('out@example.test')]);
  const ws = await Workspace.create({ name: 'Perf team', ownerId: o._id, members: [{ userId: o._id, role: 'owner' }, { userId: v._id, role: 'viewer' }] });
  await User.updateMany({ _id: { $in: [o._id, v._id] } }, { $set: { currentWorkspaceId: ws._id } });
  const show = await Project.create({ userId: o._id, workspaceId: ws._id, name: 'The Big Show' });
  const other = await Workspace.create({ name: 'Other', ownerId: x._id, members: [{ userId: x._id, role: 'owner' }] });
  await User.updateOne({ _id: x._id }, { $set: { currentWorkspaceId: other._id } });
  const recId = new mongoose.Types.ObjectId();
  const clip = await Clip.collection.insertOne({ recordingId: recId, projectId: show._id, userId: o._id, startSec: 10, endSec: 55, transcript: 'Why do shows fail? Because nobody plans.', title: 'Why', score: 70, moment: { label: 'insight' } });
  const post = async (wsId: Id, platform: string, title: string, values: Record<string, number>, clipId?: Id) => {
    const p = await SocialPost.collection.insertOne({
      workspaceId: wsId, userId: o._id, accountId: new mongoose.Types.ObjectId(), platform, accountName: 'Acc', projectId: show._id,
      source: clipId ? { kind: 'clip', id: clipId, name: title } : { kind: 'export', id: new mongoose.Types.ObjectId(), name: title },
      status: 'published', publishedAt: new Date(Date.now() - 5 * 86_400_000), progress: 1, attempts: 0, jobSeq: 0, url: 'https://example.test/v',
      youtube: { title }, createdAt: new Date(), updatedAt: new Date(), metrics: { latest: { ...values, avgViewSec: 22 } },
    });
    for (const [off, f] of [[-5, 0.2], [-1, 1]] as Array<[number, number]>) {
      await PostMetricSnapshot.collection.insertOne({ postId: p.insertedId, workspaceId: wsId, userId: o._id, accountId: new mongoose.Types.ObjectId(), platform, day: day(off), takenAt: new Date(), values: Object.fromEntries(Object.entries(values).map(([k, n]) => [k, Math.round(n * f)])), expiresAt: new Date(Date.now() + 86_400_000 * 30) });
    }
  };
  await post(ws._id as Id, 'youtube', '=Clip one', { views: 1000, likes: 50, comments: 4, shares: 3 }, clip.insertedId);
  await post(ws._id as Id, 'tiktok', 'Full episode', { views: 5000, likes: 200 });
  await post(other._id as Id, 'youtube', 'Not yours', { views: 99999 });
  return { owner: generateAccessToken(o), viewer: generateAccessToken(v), outsider: generateAccessToken(x), ws: ws._id as Id };
}

async function flows(t: { owner: string; viewer: string; outsider: string }): Promise<void> {
  const r = await call(`/api/social/performance?from=${day(-27)}&to=${day(0)}`, t.owner);
  const rows = (r.body.rows ?? []) as Array<{ title: string; show: string; lengthSec?: number; topic?: string; hook?: string; values: Record<string, number>; retention?: number }>;
  check(r.status === 200 && rows.length === 2, 'rows: the workspace posts, not the other workspace', rows.map((x) => x.title));
  const clip = rows.find((x) => x.lengthSec === 45);
  check(Boolean(clip) && clip?.show === 'The Big Show' && clip.topic === 'insight' && clip.hook === 'Why do shows fail?', 'rows: clip length, show, topic, hook', clip);
  check(clip?.values.views === 1000 && clip.retention === 0.49, 'rows: gains in range and retention', clip);
  const platforms = (r.body.platforms ?? []) as Array<{ key: string; totals: Record<string, number> }>;
  check(platforms.length === 2 && platforms.find((p) => p.key === 'tiktok')?.totals.views === 5000, 'rollup per platform', platforms);
  check(((r.body.top ?? []) as Array<{ title: string }>)[0]?.title === 'Full episode', 'top content first');
  check((r.body.worked as { enough?: boolean }).enough === false, 'what worked: says it needs more posts');
  check(r.body.canExport === true, 'owner may export');
  const narrow = await call(`/api/social/performance?from=${day(-2)}&to=${day(0)}`, t.owner);
  const nrow = ((narrow.body.rows ?? []) as Array<{ lengthSec?: number; values: Record<string, number> }>).find((x) => x.lengthSec === 45);
  check(nrow?.values.views === 800, 'range: only what was gained inside it', nrow);
  const v = await call('/api/social/performance', t.viewer);
  check(v.status === 200 && v.body.canExport === false, 'viewer reads, cannot export');
  check((await call('/api/social/performance.csv', t.viewer)).status === 403, 'viewer CSV 403');
  const csv = await request(port, 'GET', `/api/social/performance.csv?from=${day(-27)}&to=${day(0)}`, { headers: { Connection: 'close', Authorization: `Bearer ${t.owner}` } });
  const text = String((csv.body as { raw?: string }).raw ?? '');
  check(csv.status === 200 && String(csv.headers['content-type']).startsWith('text/csv') && text.startsWith('published_at,') && text.includes("'=Clip one"), 'CSV for editors, formula-safe', text.slice(0, 200));
  const out = await call('/api/social/performance', t.outsider);
  check(out.status === 200 && ((out.body.rows ?? []) as unknown[]).length === 1, 'another workspace sees only its own');
  check((await call('/api/social/performance?from=2026-13-40', t.owner)).status === 200, 'a bad date falls back to the default range');
}

async function app(): Promise<Server> {
  const express = (await import('express')).default;
  const a = express();
  a.use(express.json());
  a.use('/api/social', (await import('../../../../routes/socialRoutes')).default);
  port = await freePort();
  return new Promise((r) => { const s = a.listen(port, '127.0.0.1', () => r(s)); });
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('performance');
  const server = await app();
  try {
    await flows(await seed());
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    server.close();
    await closeCheckDb();
    redis.kill();
  }
  finish();
}

void main();
