// scripts/ci/rate-limits.cjs: the e2e rate-limit reset is opt-in, clears only
// rate-limit counts (never other keys), matches the prefix the API's limiters
// really write, and leaves the limits themselves alone. Needs Redis (REDIS_HOST /
// REDIS_PORT, the same as the other 'db' checks). It only touches keys under a
// prefix made for this run, so it is safe on a shared Redis too.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const { RATE_LIMIT_PREFIX, resetTarget, clearRateLimits } = require('../rate-limits.cjs');
const Redis = require('ioredis');

let failed = 0;
let passed = 0;
const ok = (name, got, want) => {
  const good = JSON.stringify(got) === JSON.stringify(want);
  if (good) passed++; else failed++;
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${good ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

// Opt-in only.
ok('off without the flag', resetTarget({}), null);
ok('off when the flag is not exactly 1', resetTarget({ E2E_RESET_RATE_LIMITS: 'true' }), null);
ok('on with the flag, default Redis', resetTarget({ E2E_RESET_RATE_LIMITS: '1' }), { host: '127.0.0.1', port: 6379 });
ok('on with the flag, the stack\'s Redis', resetTarget({ E2E_RESET_RATE_LIMITS: '1', E2E_REDIS_HOST: 'redis', E2E_REDIS_PORT: '6400' }), { host: 'redis', port: 6400 });
let threw = false;
try { resetTarget({ E2E_RESET_RATE_LIMITS: '1', E2E_REDIS_PORT: 'x' }); } catch { threw = true; }
ok('a bad port is refused', threw, true);

// The prefix is the one the API's limiters write, and the limits are not read from anywhere this touches.
const store = fs.readFileSync(path.join(root, 'backend/src/middleware/rateLimitStore.ts'), 'utf8');
ok('limiters key under rl:<name>:', store.includes('this.prefix = `rl:${name}:`'), true);
ok('the reset prefix matches it', RATE_LIMIT_PREFIX, 'rl:');
const limits = fs.readFileSync(path.join(root, 'backend/src/middleware/rateLimit.ts'), 'utf8');
ok('production limits do not read E2E_ settings', /E2E_|RESET_RATE/.test(limits + store), false);

threw = false;
try { await clearRateLimits({ host: '127.0.0.1', port: 1 }, 'studio:'); } catch (e) { threw = /Refusing/.test(e.message); }
ok('refuses to clear anything outside rl:*', threw, true);

// Against Redis: counts under a prefix made for this run go, everything else stays.
const target = { host: process.env.REDIS_HOST ?? '127.0.0.1', port: Number(process.env.REDIS_PORT ?? 6379) };
const run = `rl:check-${process.pid}-${Date.now()}:`;
const keep = `check-keep-${process.pid}-${Date.now()}`;
const redis = new Redis({ ...target, lazyConnect: true, maxRetriesPerRequest: 1 });
await redis.connect();
try {
  for (let i = 0; i < 1200; i++) await redis.set(`${run}${i}`, '30', 'PX', 60_000); // more than one SCAN page
  await redis.set(keep, 'x', 'PX', 60_000);
  const gone = await clearRateLimits(target, run);
  ok('every count under the prefix is deleted', gone, 1200);
  ok('none left', (await redis.keys(`${run}*`)).length, 0);
  ok('other keys stay', await redis.get(keep), 'x');
  ok('a second clear finds nothing', await clearRateLimits(target, run), 0);
} finally {
  const left = await redis.keys(`${run}*`);
  if (left.length) await redis.del(...left);
  await redis.del(keep);
  redis.disconnect();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
