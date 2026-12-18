// Standalone check for the production process split and Redis settings (docs/DEPLOY.md). Pure: no database, no Redis.
//
//   run (from backend/):  npx tsx src/config/__checks__/process-role.check.ts
//
// Asserts: REDIS_URL (redis:// and rediss://) and host/port/password/TLS settings become the right
// ioredis options; an api process never registers a queue processor (workOn), while all and worker do,
// and every other queue method still reaches the queue.

import type { Queue } from 'bull';

let n = 0;
let fail = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

async function main(): Promise<void> {
  // env.ts refuses to load without these; the values are never used.
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/check' /* never backend/.env's dev database; port 1 refuses any stray connect */;
  process.env.JWT_SECRET ??= 'check';
  process.env.JWT_REFRESH_SECRET ??= 'check';
  const { redisOptionsFrom } = await import('../redis');
  const { runsJobs, workOn } = await import('../processRole');

  const base = { REDIS_HOST: '10.0.0.5', REDIS_PORT: 6380, REDIS_URL: '', REDIS_USERNAME: '', REDIS_PASSWORD: '', REDIS_TLS: false };
  const plain = redisOptionsFrom(base);
  t('host and port only', plain.host === '10.0.0.5' && plain.port === 6380 && !plain.password && !plain.tls, plain);
  const pw = redisOptionsFrom({ ...base, REDIS_PASSWORD: 's3cret', REDIS_USERNAME: 'default', REDIS_TLS: true });
  t('password, username and TLS', pw.password === 's3cret' && pw.username === 'default' && Boolean(pw.tls), { ...pw, password: '***' });
  const url = redisOptionsFrom({ ...base, REDIS_URL: 'rediss://default:p%40ss@redis.example.net:12345/2' });
  t('rediss:// URL: TLS, decoded password, db', url.host === 'redis.example.net' && url.port === 12345 && url.password === 'p@ss' && url.username === 'default' && url.db === 2 && Boolean(url.tls));
  const plainUrl = redisOptionsFrom({ ...base, REDIS_URL: 'redis://cache:6379' });
  t('redis:// URL without TLS', plainUrl.host === 'cache' && plainUrl.port === 6379 && !plainUrl.tls && plainUrl.db === undefined);
  t('URL wins over host/port', url.host !== base.REDIS_HOST);
  let refused = false;
  try { redisOptionsFrom({ ...base, REDIS_URL: 'http://cache:6379' }); } catch { refused = true; }
  t('a non-redis URL is refused', refused);

  t('api runs no jobs', !runsJobs('api'));
  t('worker and all run jobs', runsJobs('worker') && runsJobs('all'));

  const calls: string[] = [];
  const fake = {
    name: 'fake',
    process: () => { calls.push('process'); return Promise.resolve(); },
    add: () => { calls.push('add'); return Promise.resolve(); },
  } as unknown as Queue<unknown>;
  void workOn(fake, 'api').process(async () => undefined);
  t('api: process is a no-op', !calls.includes('process'), calls);
  void workOn(fake, 'api').add({});
  t('api: add still reaches the queue', calls.includes('add'), calls);
  t('api: other fields read through', workOn(fake, 'api').name === 'fake');
  void workOn(fake, 'worker').process(async () => undefined);
  t('worker: process registers', calls.includes('process'), calls);
  t('worker: the queue itself, not a wrapper', workOn(fake, 'worker') === fake);

  process.stdout.write(`\n${n - fail} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main();
