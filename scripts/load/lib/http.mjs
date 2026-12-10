// A small API client over undici: Bearer sign-in, JSON in and out, a connection
// pool sized for the run, and timing through runner.timed.
import { Agent, fetch, FormData } from 'undici';
import { timed } from './runner.mjs';

/** @typedef {import('./stats.mjs').Sample} Sample */

/**
 * @typedef {object} CallOptions
 * @property {string} [token]            Bearer access token
 * @property {unknown} [json]            body sent as JSON
 * @property {FormData} [form]           multipart form body
 * @property {Uint8Array} [bytes]        raw body
 * @property {Record<string, string>} [headers]
 * @property {number[]} [okStatus]       statuses that count as success (default 2xx and 3xx)
 * @property {boolean} [raw]             do not parse the answer as JSON
 * @property {string} [ip]               the person's own address, sent as X-Forwarded-For (only with LOAD_SPOOF_IPS=1;
 *                                       the API must run with TRUST_PROXY=1, and a real load balancer overwrites it)
 */

/** @typedef {{ status: number, ok: boolean, body: unknown, headers: Headers }} Answer */

const SPOOF = process.env.LOAD_SPOOF_IPS === '1';

/**
 * A distinct private address per simulated person (10.x.y.z), so per-address limits
 * count each person on their own, as they would behind a real load balancer.
 * @param {number} i
 */
export const ipFor = (i) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;

export class Api {
  /**
   * @param {URL} base API origin, e.g. https://api.staging.example.net
   * @param {{ connections?: number, insecureTls?: boolean, timeoutMs?: number }} [opts]
   */
  constructor(base, opts = {}) {
    this.base = base.href.replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.agent = new Agent({
      connections: opts.connections ?? 64,
      connect: { rejectUnauthorized: !opts.insecureTls },
      headersTimeout: this.timeoutMs,
      bodyTimeout: this.timeoutMs,
    });
  }

  /**
   * @param {string} method
   * @param {string} pathOrUrl a path under the API, or a full URL (presigned storage links)
   * @param {CallOptions} [o]
   * @returns {Promise<Answer>}
   */
  async call(method, pathOrUrl, o = {}) {
    /** @type {Record<string, string>} */
    const headers = { ...(o.headers ?? {}) };
    if (o.token) headers.authorization = `Bearer ${o.token}`;
    if (o.ip && SPOOF) headers['x-forwarded-for'] = o.ip;
    /** @type {string | FormData | Uint8Array | undefined} */
    let body;
    if (o.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(o.json); }
    else if (o.form) body = o.form;
    else if (o.bytes) body = o.bytes;
    const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${this.base}${pathOrUrl}`;
    const res = await fetch(url, { method, headers, body, dispatcher: this.agent, redirect: 'manual', signal: AbortSignal.timeout(this.timeoutMs) });
    const text = await res.text();
    /** @type {unknown} */
    let parsed = text;
    if (!o.raw && text && (res.headers.get('content-type') ?? '').includes('json')) {
      try { parsed = JSON.parse(text); } catch { parsed = text; }
    }
    const ok = o.okStatus ? o.okStatus.includes(res.status) : res.status >= 200 && res.status < 400;
    return { status: res.status, ok, body: parsed, headers: res.headers };
  }

  /**
   * A timed call: the Sample for the report plus the answer (undefined when the call threw).
   * @param {string} label
   * @param {string} method
   * @param {string} pathOrUrl
   * @param {CallOptions} [o]
   * @returns {Promise<{ sample: Sample, answer: Answer | undefined }>}
   */
  async timed(label, method, pathOrUrl, o = {}) {
    const { sample, value } = await timed(label, async () => {
      const a = await this.call(method, pathOrUrl, o);
      return { status: a.status, ok: a.ok, value: a };
    });
    return { sample, answer: value };
  }

  async close() {
    await this.agent.close();
  }
}

/**
 * Reads a nested field from an unknown JSON answer, e.g. field(body, 'data', 'accessToken').
 * @param {unknown} obj
 * @param {...string} keys
 * @returns {unknown}
 */
export function field(obj, ...keys) {
  let cur = obj;
  for (const k of keys) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = /** @type {Record<string, unknown>} */ (cur)[k];
  }
  return cur;
}

/** @param {unknown} v */
export const str = (v) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

/** @param {unknown} v @returns {unknown[]} */
export const arr = (v) => (Array.isArray(v) ? v : []);

/**
 * The user id inside an access token (JWT payload `userId`), without checking the signature.
 * @param {string} token
 */
export function userIdOfToken(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return str(field(payload, 'userId'));
  } catch {
    return '';
  }
}

export { FormData };
