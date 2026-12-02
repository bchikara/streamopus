import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { BlockedAddress, blockedReason, resolvePublic, type LookupAll, type Resolved } from '../urlImport/ssrfGuard';
import { systemLookup } from '../urlImport/safeFetch';
import { readEndpointUrl } from '../../utils/webhookRules';

/**
 * One signed POST to a webhook endpoint, with the same SSRF protection as
 * imports from a link (services/urlImport/ssrfGuard.ts): https on 443, every
 * address the name resolves to must be public, and the connection goes to
 * the address checked (pinned lookup), so DNS rebinding cannot move it
 * inside. Redirects are never followed (a 3xx is a failed delivery). The
 * answer is read up to 4 KB; the whole exchange times out after 10 s.
 */

export interface DeliverPolicy { lookup: LookupAll; allowPrivate: boolean; timeoutMs: number }

export const strictPolicy = (allowPrivate: boolean): DeliverPolicy => ({ lookup: systemLookup, allowPrivate, timeoutMs: 10_000 });

export class DeliveryRefused extends Error {}

export interface DeliveryAnswer { status: number; text: string }

const READ_MAX_BYTES = 4096;

/** Where the address may be sent: the checked URL and the one address to connect to; throws DeliveryRefused in plain words. */
export async function checkTarget(raw: string, policy: Pick<DeliverPolicy, 'lookup' | 'allowPrivate'>): Promise<{ url: URL; at: Resolved }> {
  const v = readEndpointUrl(raw, policy.allowPrivate);
  if (!v.ok) throw new DeliveryRefused(v.message);
  try {
    const at = await resolvePublic(v.url.hostname, policy.lookup, policy.allowPrivate ? () => null : blockedReason);
    return { url: v.url, at };
  } catch (e) {
    if (e instanceof BlockedAddress) {
      throw new DeliveryRefused(e.reason === 'no address' ? 'That address could not be found.' : 'That address points to a private or local network, which Cue does not send to.');
    }
    throw new DeliveryRefused('That address could not be found.');
  }
}

function readSome(res: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const parts: Buffer[] = [];
    let size = 0;
    res.on('data', (c: Buffer) => {
      if (size < READ_MAX_BYTES) { parts.push(c); size += c.length; } else res.destroy();
    });
    const done = () => resolve(Buffer.concat(parts).subarray(0, READ_MAX_BYTES).toString('utf8'));
    res.on('end', done);
    res.on('close', done);
    res.on('error', done);
  });
}

/** Sends `body` to the endpoint; resolves with the answer, rejects with a plain reason (refused, timeout, network). */
export async function postSigned(raw: string, body: string, headers: Record<string, string>, policy: DeliverPolicy): Promise<DeliveryAnswer> {
  const { url, at } = await checkTarget(raw, policy);
  const pinned: LookupFunction = (_host, opts, cb) => {
    if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: Array<{ address: string; family: number }>) => void)(null, [{ address: at.address, family: at.family }]);
    else cb(null, at.address, at.family);
  };
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(url, {
      method: 'POST', lookup: pinned, agent: false,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Cue-Webhooks/1.0', 'Content-Length': String(Buffer.byteLength(body)), ...headers },
    });
    const timer = setTimeout(() => req.destroy(new Error('The endpoint did not answer within 10 seconds.')), policy.timeoutMs);
    req.on('response', (res) => {
      void readSome(res).then((text) => { clearTimeout(timer); resolve({ status: res.statusCode ?? 0, text }); });
    });
    req.on('error', (e) => { clearTimeout(timer); reject(new Error(e.message.startsWith('The endpoint') ? e.message : 'Cue could not connect to the endpoint.')); });
    req.end(body);
  });
}
