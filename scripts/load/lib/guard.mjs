// Where a load script may point. Pure (the env is passed in) so __checks__/guard.check.mjs can pin every rule.
//
// Rules, in order:
//   1. TARGET must be set and be an http(s) URL (other services: their own protocols).
//   2. Known production hosts are refused always, whatever else is set.
//      Built-in list below plus LOAD_PRODUCTION_HOSTS (comma separated). Add the
//      real production domains here once they exist.
//   3. Loopback (localhost, 127.x, ::1, 0.0.0.0) is refused unless LOAD_ALLOW_LOCAL=1:
//      the dev servers on :3000/:8000 are shared with browser tests.
//   4. Any other host must look like a test stack (a label such as staging, stage,
//      stg, test, load, qa, preview, dev) or be named exactly in LOAD_ALLOW_HOST.

export const PRODUCTION_HOSTS = ['streamopus.com', 'streamopus.app', 'streamopus.io'];
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);
const TEST_LABEL = /(^|[.-])(staging|stage|stg|test|testing|load|loadtest|qa|preview|dev|sandbox)([.-]|\d|$)/i;

/** @typedef {{ ok: true, url: URL } | { ok: false, reason: string }} GuardResult */

/**
 * @param {string} host
 * @param {string[]} production
 */
function isProduction(host, production) {
  return production.some((p) => host === p || host.endsWith(`.${p}`));
}

/** @param {string} host */
export function isLoopback(host) {
  return LOOPBACK.has(host) || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/**
 * @param {string | undefined} list
 * @returns {string[]}
 */
function listOf(list) {
  return (list ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/**
 * Decides whether one address may receive load.
 * @param {string | undefined} raw the address (TARGET, the LiveKit URL, a Redis or Mongo URL)
 * @param {Record<string, string | undefined>} env
 * @param {{ name?: string, protocols?: string[] }} [opts]
 * @returns {GuardResult}
 */
export function checkAddress(raw, env, opts = {}) {
  const name = opts.name ?? 'TARGET';
  const protocols = opts.protocols ?? ['http:', 'https:'];
  if (!raw || !raw.trim()) return { ok: false, reason: `${name} is not set. Point it at a staging stack, e.g. ${name}=https://api.staging.example.net` };
  /** @type {URL} */
  let url;
  try { url = new URL(raw.trim()); } catch { return { ok: false, reason: `${name} is not a valid URL: ${raw}` }; }
  if (!protocols.includes(url.protocol)) return { ok: false, reason: `${name} must use ${protocols.join(' or ')}, got ${url.protocol}` };
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const production = [...PRODUCTION_HOSTS, ...listOf(env.LOAD_PRODUCTION_HOSTS)];
  if (isProduction(host, production)) return { ok: false, reason: `${name} ${host} is a production host. Load tests never run against production.` };
  if (isLoopback(host)) {
    if (env.LOAD_ALLOW_LOCAL === '1') return { ok: true, url };
    return { ok: false, reason: `${name} ${url.host} is this machine. The local dev servers (:3000, :8000) are shared with browser tests; set LOAD_ALLOW_LOCAL=1 only for a stack started just for this.` };
  }
  if (listOf(env.LOAD_ALLOW_HOST).includes(host)) return { ok: true, url };
  if (TEST_LABEL.test(host)) return { ok: true, url };
  return { ok: false, reason: `${name} ${host} does not look like a test stack (no staging/test/load/qa label). Name it exactly in LOAD_ALLOW_HOST if it really is one.` };
}

/**
 * True when a presigned storage link points into the named test bucket
 * (path style https://host/<bucket>/key or virtual-host style https://<bucket>.host/key).
 * @param {string} link
 * @param {string} bucket
 */
export function inBucket(link, bucket) {
  if (!bucket) return false;
  try {
    const u = new URL(link);
    return u.hostname.split('.')[0] === bucket || u.pathname.split('/')[1] === bucket;
  } catch {
    return false;
  }
}

/**
 * The API base every script uses, without a trailing slash.
 * @param {Record<string, string | undefined>} env
 * @returns {GuardResult}
 */
export function checkTarget(env) {
  const r = checkAddress(env.TARGET, env);
  if (!r.ok) return r;
  const url = new URL(r.url.href.replace(/\/+$/, ''));
  return { ok: true, url };
}
