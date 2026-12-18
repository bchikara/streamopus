// Check for the second load-test round (docs/LOAD_TEST.md): rate limits counted from the first request
// (middleware/rateLimitStore.ts), upload slots per account and platform (services/social/publishSlots.ts)
// and TikTok's daily cap (services/social/tiktokQuota.ts). Its own redis-server; no Mongo.
//   run: cd backend && npx tsx src/services/__checks__/scale-fixes-db.check.ts
import net from 'net';
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import type { Options } from 'express-rate-limit';

let failed = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && extra !== undefined ? `  ${JSON.stringify(extra)}` : ''}\n`);
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

async function startRedis(port: number): Promise<ChildProcess> {
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    if (await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); })) break;
    await pause(100);
  }
  return child;
}

async function rateLimits(port: number): Promise<ChildProcess> {
  const { rateLimitStoreReady, redisWindowHit, RedisRateLimitStore } = await import('../../middleware/rateLimitStore');
  // Redis not running yet: the first requests after a start are still counted (in this process).
  const early: number[] = [];
  for (let i = 0; i < 3; i++) early.push((await redisWindowHit('rl:check:early', 60_000)).count);
  t('before Redis answers, hits count in memory (1, 2, 3)', early.join() === '1,2,3', early);
  const store = new RedisRateLimitStore('check');
  store.init({ windowMs: 60_000 } as Options);
  const a = await store.increment('k');
  const b = await store.increment('k');
  t('the limiter store counts with Redis down', a.totalHits === 1 && b.totalHits === 2, [a.totalHits, b.totalHits]);
  t('waiting for Redis gives up when it is not there', !(await rateLimitStoreReady(300)));
  const redis = await startRedis(port);
  t('the store is ready once Redis runs', await rateLimitStoreReady(10_000));
  const shared: number[] = [];
  for (let i = 0; i < 2; i++) shared.push((await redisWindowHit('rl:check:shared', 60_000)).count);
  t('with Redis up, hits count in Redis', shared.join() === '1,2', shared);
  const carried = (await redisWindowHit('rl:check:early', 60_000)).count;
  t('hits counted before Redis answered still count after (3 in memory + 1 in Redis)', carried === 4, carried);
  return redis;
}

async function slots(): Promise<void> {
  const { takeUploadSlot } = await import('../social/publishSlots');
  const a1 = await takeUploadSlot('youtube', 'acc-1', 2);
  t('a free account and platform get a slot', a1 !== null);
  t('the same account waits while it uploads', (await takeUploadSlot('youtube', 'acc-1', 2)) === null);
  const a2 = await takeUploadSlot('youtube', 'acc-2', 2);
  t('another account uploads at the same time', a2 !== null);
  t('the platform cap holds (2 at once)', (await takeUploadSlot('youtube', 'acc-3', 2)) === null);
  t('another platform is not held by it', (await takeUploadSlot('tiktok', 'acc-3', 2)) !== null);
  await a1?.release();
  const again = await takeUploadSlot('youtube', 'acc-1', 2);
  t('a released slot is free again', again !== null);
  await Promise.all([again?.release(), a2?.release()]);
}

async function tiktokCap(): Promise<void> {
  const { tiktokCapPlan } = await import('../social/tiktokQuota');
  const now = Date.UTC(2026, 11, 10, 12);
  const hours = (n: number) => Array.from({ length: n }, (_, i) => new Date(now - (i + 1) * 3600_000));
  t('under the cap there is room', tiktokCapPlan(hours(14), now, 15).ok);
  const full = tiktokCapPlan(hours(15), now, 15);
  t('at the cap the post waits (quota)', !full.ok && full.error.kind === 'quota');
  const retry = !full.ok ? (full.error as unknown as { retryAt: Date }).retryAt.getTime() : 0;
  t('it waits until the oldest post is a day old', retry === now - 15 * 3600_000 + 86_400_000 + 60_000, new Date(retry).toISOString());
  t('posts older than a day do not count', tiktokCapPlan([...hours(10), new Date(now - 25 * 3600_000), new Date(now - 30 * 3600_000)], now, 11).ok);
}

async function main(): Promise<void> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis');
  const port = await freePort();
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  process.env.REDIS_URL = '';
  process.env.SOCIAL_QUEUE_PREFIX = `check-${process.pid}`;
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/check' /* never backend/.env's dev database; port 1 refuses any stray connect */;
  process.env.JWT_SECRET ??= 'check';
  process.env.JWT_REFRESH_SECRET ??= 'check';
  const redis = await rateLimits(port);
  try {
    await slots();
    await tiktokCap();
  } finally {
    redis.kill();
  }
  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
  process.exit(failed ? 1 : 0);
}

void main().catch((e: Error) => { process.stdout.write(`FAIL ${e.message}\n`); process.exit(1); });
