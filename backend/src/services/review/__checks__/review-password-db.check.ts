/**
 * collab-link-password: an optional password per review link
 * (services/review/linkPassword.ts, utils/reviewPass.ts, controllers/reviewController.ts).
 * - set at making or later, stored only as a bcrypt hash; the owner's view says
 *   `hasPassword`, never the hash; a too-short one is refused
 * - without the pass every public route answers 401 `state: password`
 *   (page, comments, media, presence, comment, approval); the owner signed in passes
 * - a wrong password is 401, the right one sets an httpOnly pass cookie;
 *   a pass for one link does not open another
 * - changing the password ends old passes; clearing it opens the link again
 * - tries are limited per connection and link (11th = 429)
 * - only FAILED tries count, per link and network group (IPv4 /24, IPv6 /48):
 *   a flood of wrong passwords from one group does not block another group's
 *   right password; successes never count
 * - tries are reserved atomically: 50 concurrent wrong guesses from one group
 *   get exactly the group limit checked
 * - rotating groups hit the absolute per-link ceiling: then nobody gets a try
 *   (even with the right password) and the owner is notified once; changing
 *   the password reopens it at once
 * - Redis down: refused (fails closed)
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-password-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import { finish } from '../../publicApi/__checks__/harness';
import { call, check, makeLink, startReview, type Harness } from './reviewHarness';

const KEY = 'p'.repeat(32);
const cookieOf = (h: Record<string, unknown>): string => String((h['set-cookie'] as string[] | undefined)?.[0] ?? '').split(';')[0];

const tryAs = async (h: Harness, token: string, ip: string, password: string) => (await call(h.port, 'POST', `/api/review/${token}/unlock`, { ip, body: { password } })).status;

/** Only failures count, per network group; a right password from another group passes; successes never count. */
async function groups(h: Harness): Promise<void> {
  const { token } = await makeLink(h, { kind: 'export', id: h.f.newExport, password: 'other words' });
  const { setPassLimitsForChecks } = await import('../linkPassword');
  setPassLimitsForChecks({ group: 3, link: 100 });
  for (let i = 0; i < 3; i++) await tryAs(h, token, `10.1.1.${i + 1}`, `wrong ${i}`);
  check(await tryAs(h, token, '10.1.1.9', 'other words') === 429, 'a group with 3 failures waits, even with the right password');
  check(await tryAs(h, token, '10.2.2.1', 'other words') === 204, "another group's right password passes");
  for (let i = 0; i < 5; i++) check(await tryAs(h, token, '10.3.3.1', 'other words') === 204, `success ${i + 1} from one group never counts`);
  check(await tryAs(h, token, '10.3.3.2', 'wrong again') === 401, 'after 5 successes the group still has its failures to spend');
  check(await tryAs(h, token, '2001:db8:1:1::1', 'w1') === 401 && await tryAs(h, token, '2001:db8:1:2::1', 'w2') === 401 && await tryAs(h, token, '2001:db8:1:3::1', 'w3') === 401, 'IPv6: three /64s of one /48');
  check(await tryAs(h, token, '2001:db8:1:4::1', 'other words') === 429, 'IPv6 failures are counted per /48');
  setPassLimitsForChecks(null);
}

/** 50 wrong guesses at once from one network never get more than the group limit through. */
async function concurrent(h: Harness): Promise<void> {
  const { token } = await makeLink(h, { kind: 'export', id: h.f.newExport, password: 'other words' });
  const { setPassLimitsForChecks } = await import('../linkPassword');
  setPassLimitsForChecks({ group: 10, link: 100 });
  const all = await Promise.all(Array.from({ length: 50 }, (_, i) => tryAs(h, token, `10.7.7.${i + 1}`, `guess ${i}`)));
  check(all.filter((x) => x === 401).length === 10 && all.filter((x) => x === 429).length === 40, 'concurrent: exactly the group limit was checked', { checked: all.filter((x) => x === 401).length });
  setPassLimitsForChecks(null);
}

/** Rotating networks hit the absolute per-link ceiling: then nobody gets a try, and the owner is told once. */
async function ceiling(h: Harness): Promise<void> {
  const { token } = await makeLink(h, { kind: 'export', id: h.f.newExport, password: 'other words' });
  const { setPassLimitsForChecks } = await import('../linkPassword');
  const { Notification } = await import('../../../models/Notification');
  setPassLimitsForChecks({ group: 3, link: 6 });
  for (let i = 0; i < 6; i++) check(await tryAs(h, token, `10.${20 + i}.0.1`, `guess ${i}`) === 401, `rotating group ${i + 1} gets one wrong try`);
  const locked = await call(h.port, 'POST', `/api/review/${token}/unlock`, { ip: '10.40.0.1', body: { password: 'other words' } });
  check(locked.status === 429 && locked.body.code === 'locked', 'past the ceiling even a fresh group with the right password waits', locked.body);
  check(await tryAs(h, token, '10.41.0.1', 'other words') === 429, 'still locked for the next network');
  await new Promise((r) => setTimeout(r, 300));
  const notes = await Notification.countDocuments({ userId: h.f.owner, kind: 'review_link_locked' });
  check(notes === 1, 'the owner is told once', notes);
  const ownerOf = (await call(h.port, 'GET', `/api/shares?edit=${h.f.edit}`, { as: h.f.ownerToken })).body.shares as Array<{ id: string; url: string | null }>;
  const id = ownerOf.find((x) => x.url?.endsWith(token))?.id;
  await call(h.port, 'PATCH', `/api/shares/${String(id)}`, { as: h.f.ownerToken, body: { password: 'brand new words' } });
  check(await tryAs(h, token, '10.42.0.1', 'brand new words') === 204, 'a changed password reopens a locked link at once');
  check(await tryAs(h, token, '10.43.0.1', 'other words') === 401, 'the old password no longer works');
  setPassLimitsForChecks(null);
}

/** Redis unreadable: password entry is refused (fails closed). */
async function redisDown(h: Harness): Promise<void> {
  const { token } = await makeLink(h, { kind: 'export', id: h.f.newExport, password: 'other words' });
  h.stopRedis();
  await new Promise((r) => setTimeout(r, 800));
  check(await tryAs(h, token, '10.50.0.1', 'other words') === 429, 'Redis down: refused, never checked without the limiter');
}

async function main(): Promise<void> {
  const h = await startReview('review-password');
  const { f, port } = h;
  const { ShareLink } = await import('../../../models/ShareLink');
  const short = await call(port, 'POST', '/api/shares', { as: f.ownerToken, body: { kind: 'export', id: f.newExport, password: 'abc' } });
  check(short.status === 400, 'a too-short password is refused', short.status);
  const a = await makeLink(h, { kind: 'export', id: f.newExport, password: 'blue harbour' });
  const b = await makeLink(h, { kind: 'export', id: f.newExport, password: 'other words' });
  check(a.share.hasPassword === true && !JSON.stringify(a.share).includes('passHash'), 'owner view says hasPassword, no hash');
  const row = await ShareLink.findById(a.id).lean<{ passHash?: string }>();
  check(Boolean(row?.passHash?.startsWith('$2')) && !String(row?.passHash).includes('blue'), 'stored as a bcrypt hash');

  const base = `/api/review/${a.token}`;
  for (const [m, p, body] of [['GET', '', undefined], ['GET', '/comments', undefined], ['GET', '/media/video', undefined], ['POST', '/here', {}], ['POST', '/comments', { name: 'R', body: 'x', at: 1 }], ['POST', '/approval', { name: 'R', decision: 'approved' }]] as const) {
    const r = await call(port, m, `${base}${p}`, { key: KEY, body });
    check(r.status === 401 && r.body.state === 'password', `locked: ${m} ${p || '/'}`, r.status);
  }
  check((await call(port, 'GET', base, { as: f.ownerToken })).status === 200, 'the owner signed in passes');
  check((await call(port, 'GET', base, { as: f.outsiderToken })).status === 401, 'another account does not');

  const wrong = await call(port, 'POST', `${base}/unlock`, { body: { password: 'nope nope' } });
  check(wrong.status === 401 && !wrong.headers['set-cookie'], 'wrong password: 401, no cookie');
  const right = await call(port, 'POST', `${base}/unlock`, { body: { password: 'blue harbour' } });
  const cookie = cookieOf(right.headers);
  check(right.status === 204 && /HttpOnly/i.test(String(right.headers['set-cookie'])), 'right password: 204 with an httpOnly pass', right.headers['set-cookie']);
  check((await call(port, 'GET', base, { key: KEY, cookie })).status === 200, 'the pass opens the page');
  check((await call(port, 'GET', `/api/review/${b.token}`, { key: KEY, cookie })).status === 401, "one link's pass does not open another");
  check((await call(port, 'POST', `${base}/comments`, { key: KEY, cookie, body: { name: 'Rita', body: 'Fine', at: 2 } })).status === 201, 'with the pass a guest comments');

  await call(port, 'PATCH', `/api/shares/${a.id}`, { as: f.ownerToken, body: { password: 'new harbour' } });
  check((await call(port, 'GET', base, { key: KEY, cookie })).status === 401, 'a changed password ends old passes');
  await call(port, 'PATCH', `/api/shares/${a.id}`, { as: f.ownerToken, body: { password: null } });
  check((await call(port, 'GET', base, { key: KEY })).status === 200, 'a cleared password opens the link');
  const list = await call(port, 'GET', `/api/shares?edit=${f.edit}`, { as: f.ownerToken });
  check((list.body.shares as Array<{ id: string; hasPassword: boolean }>).find((s) => s.id === a.id)?.hasPassword === false, 'owner view follows');

  let last = 0;
  for (let i = 0; i < 11; i++) last = (await call(port, 'POST', `/api/review/${b.token}/unlock`, { body: { password: `guess ${i}` } })).status;
  check(last === 429, 'tries limited per connection and link', last);

  await groups(h);
  await concurrent(h);
  await ceiling(h);
  await redisDown(h);
  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-password-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
