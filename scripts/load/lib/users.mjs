// Throwaway accounts for one run: made through the normal sign-up API, verified,
// signed in, and deleted again at the end (DELETE /api/auth/account removes
// their shows, sessions and files too).
//
// Verification (sign-in needs a verified address). LOAD_VERIFY picks how:
//   outbox  the staging API runs with EMAIL_MODE=outbox and its outbox folder is
//           readable here (LOAD_OUTBOX_DIR): the link is read from the saved email.
//   mongo   LOAD_MONGO_URI points at the staging database: only this run's
//           addresses are marked verified. The URI passes the same host guard.
// Or LOAD_USERS_FILE: a JSON list of {email, password} of verified test
// accounts; these are signed in only and never deleted.
//
// Addresses are lt-<run>-<n>@load-test.example.com. Sign-up refuses .invalid and
// .test addresses (utils/authRules.ts isReservedEmail), so the kit uses a name
// under example.com (RFC 2606), whose null MX (RFC 7505) accepts no mail: even an
// API that really sends cannot reach anyone. Run with EMAIL_MODE=outbox anyway.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { field, ipFor, str, userIdOfToken } from './http.mjs';
import { checkAddress } from './guard.mjs';
import { KIT_DIR, intEnv, pool, sleep, strEnv } from './runner.mjs';

/** @typedef {import('./http.mjs').Api} Api */
/** @typedef {import('./stats.mjs').Sample} Sample */
/** @typedef {{ email: string, password: string, token: string, userId: string, mine: boolean, ip: string }} LoadUser */

/** Sign-ups and sign-ins in flight at once (each is a password hash on the API). */
const AUTH_CONCURRENCY = intEnv('LOAD_AUTH_CONCURRENCY', 1, { min: 1, max: 32 });
/** The n-th address of a run's accounts (see http.mjs ipFor). */
const emailIndex = (/** @type {string} */ email) => Number(email.match(/-(\d+)@/)?.[1] ?? 0);

export const LOAD_DOMAIN = 'load-test.example.com';
const PASSWORD = 'Lt-9xq!Vb27-loadkit';

/**
 * @param {string} run
 * @param {number} i
 */
export const emailFor = (run, i) => `lt-${run}-${i}@${LOAD_DOMAIN}`;

/**
 * Reads the verification token from the newest saved email to this address.
 * @param {string} dir
 * @param {string} email
 */
function tokenFromOutbox(dir, email) {
  if (!fs.existsSync(dir)) return '';
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().reverse();
  for (const f of files) {
    const msg = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (str(field(msg, 'to')).toLowerCase() !== email) continue;
    const m = `${str(field(msg, 'html'))} ${str(field(msg, 'text'))}`.match(/\/verify\/([A-Za-z0-9_-]{20,})/);
    if (m) return m[1];
  }
  return '';
}

/**
 * Marks this run's addresses verified directly in the staging database.
 * @param {string[]} emails
 */
async function verifyInMongo(emails) {
  const uri = strEnv('LOAD_MONGO_URI');
  const ok = checkAddress(uri, process.env, { name: 'LOAD_MONGO_URI', protocols: ['mongodb:', 'mongodb+srv:'] });
  if (!ok.ok) throw new Error(ok.reason);
  const req = createRequire(path.join(KIT_DIR, '..', '..', 'backend', 'package.json'));
  /** @type {{ MongoClient: new (uri: string) => { connect(): Promise<unknown>, db(): { collection(n: string): { updateMany(q: object, u: object): Promise<unknown> } }, close(): Promise<void> } }} */
  const mongodb = req('mongodb');
  const client = new mongodb.MongoClient(uri);
  await client.connect();
  try {
    const onlyOurs = emails.filter((e) => e.endsWith(`@${LOAD_DOMAIN}`));
    await client.db().collection('users').updateMany({ email: { $in: onlyOurs } }, { $set: { emailVerified: true } });
  } finally {
    await client.close();
  }
}

/**
 * @param {Api} api
 * @param {string} email
 * @param {string} password
 * @param {Sample[]} samples
 */
async function signIn(api, email, password, samples) {
  const { sample, answer } = await api.timed('auth.signin', 'POST', '/api/auth/signin', { json: { email, password }, ip: ipFor(emailIndex(email) + 1) });
  samples.push(sample);
  return str(field(answer?.body, 'data', 'accessToken'));
}

/**
 * Signs up `count` accounts (stops early on 429: sign-up allows 10 an hour per address).
 * @param {Api} api
 * @param {string} run
 * @param {number} count
 * @param {Sample[]} samples
 * @returns {Promise<string[]>} the addresses that were created
 */
async function signUpAll(api, run, count, samples) {
  /** @type {string[]} */
  const made = [];
  let limited = false;
  await pool(Array.from({ length: count }, (_, i) => i), AUTH_CONCURRENCY, async (i) => {
    if (limited) return;
    const email = emailFor(run, i);
    const { sample } = await api.timed('auth.signup', 'POST', '/api/auth/signup', { json: { name: `Load ${i}`, email, password: PASSWORD }, ip: ipFor(i + 1) });
    samples.push(sample);
    if (sample.status === 429) limited = true;
    else if (sample.ok) made.push(email);
  });
  if (limited) throw new Error(`Sign-up hit its rate limit after ${made.length} accounts (10 an hour per address). Use LOAD_USERS_FILE, fewer users, or LOAD_SPOOF_IPS=1 on a TRUST_PROXY=1 test stack.`);
  return made;
}

/**
 * Makes, verifies and signs in the accounts for a run.
 * @param {Api} api
 * @param {string} run
 * @param {number} count
 * @param {Sample[]} samples setup timings go here (reported separately from the load)
 * @returns {Promise<LoadUser[]>}
 */
export async function makeUsers(api, run, count, samples) {
  const file = strEnv('LOAD_USERS_FILE');
  if (file) {
    /** @type {Array<{ email: string, password: string }>} */
    const list = JSON.parse(fs.readFileSync(file, 'utf8')).slice(0, count);
    return pool(list, Math.max(4, AUTH_CONCURRENCY), async (u, i) => ({ ...u, token: await signIn(api, u.email, u.password, samples), userId: '', mine: false, ip: ipFor(i + 1) }))
      .then((us) => us.filter((u) => u.token).map((u) => ({ ...u, userId: userIdOfToken(u.token) })));
  }
  const mode = strEnv('LOAD_VERIFY');
  if (mode !== 'outbox' && mode !== 'mongo') throw new Error('Set LOAD_VERIFY=outbox (with LOAD_OUTBOX_DIR) or LOAD_VERIFY=mongo (with LOAD_MONGO_URI), or give LOAD_USERS_FILE.');
  const made = await signUpAll(api, run, count, samples);
  /** @type {LoadUser[]} */
  const users = [];
  if (mode === 'mongo') {
    await verifyInMongo(made);
    users.push(...(await pool(made, AUTH_CONCURRENCY, async (email) => ({ email, password: PASSWORD, token: await signIn(api, email, PASSWORD, samples), userId: '', mine: true, ip: ipFor(emailIndex(email) + 1) }))));
  } else {
    await sleep(1000);
    const dir = strEnv('LOAD_OUTBOX_DIR');
    for (const email of made) {
      const token = tokenFromOutbox(dir, email);
      const { sample, answer } = await api.timed('auth.verify', 'GET', `/api/auth/verify-email/${token || 'missing'}`);
      samples.push(sample);
      users.push({ email, password: PASSWORD, token: str(field(answer?.body, 'data', 'accessToken')), userId: '', mine: true, ip: ipFor(emailIndex(email) + 1) });
    }
  }
  return users.filter((u) => u.token).map((u) => ({ ...u, userId: userIdOfToken(u.token) }));
}

/**
 * Deletes every account this run made (and any guest identities passed in).
 * @param {Api} api
 * @param {Array<{ token: string, mine: boolean, ip?: string, password?: string }>} users
 * @returns {Promise<{ deleted: number, failed: number }>}
 */
export async function deleteUsers(api, users) {
  const ours = users.filter((u) => u.mine && u.token);
  const results = await pool(ours, 4, async (u) => {
    try { return (await api.call('DELETE', '/api/auth/account', { token: u.token, ip: u.ip, json: u.password ? { password: u.password } : {} })).ok; } catch { return false; }
  });
  const deleted = results.filter(Boolean).length;
  return { deleted, failed: results.length - deleted };
}

/**
 * A show for one user (POST /api/projects).
 * @param {Api} api
 * @param {LoadUser} u
 * @param {string} name
 * @param {Sample[]} samples
 */
export async function makeShow(api, u, name, samples) {
  const { sample, answer } = await api.timed('setup.show', 'POST', '/api/projects', { token: u.token, json: { name }, ip: u.ip });
  samples.push(sample);
  return str(field(answer?.body, 'show', 'id'));
}

/**
 * A session booked for today (POST /api/sessions).
 * @param {Api} api
 * @param {LoadUser} u
 * @param {string} name
 * @param {Sample[]} samples
 * @param {string} [projectId] the show it belongs to (take uploads need one)
 */
export async function makeSession(api, u, name, samples, projectId) {
  const date = new Date().toISOString().slice(0, 10);
  const { sample, answer } = await api.timed('setup.session', 'POST', '/api/sessions', {
    token: u.token, ip: u.ip, json: { name, date, startTime: '00:00', endTime: '23:59', timezone: 'UTC' },
  });
  samples.push(sample);
  const id = str(field(answer?.body, 'session', '_id'));
  // A session is linked to its show by an update (PUT /api/sessions/:id {projectId}), as the app's schedule flow does.
  if (id && projectId) samples.push((await api.timed('setup.session-link', 'PUT', `/api/sessions/${id}`, { token: u.token, ip: u.ip, json: { projectId } })).sample);
  return id;
}
