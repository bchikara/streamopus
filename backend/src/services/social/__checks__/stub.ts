import type { Http } from '../types';

/**
 * A stand-in for fetch in the social checks: answers from a script, in
 * order, and remembers every request (method, url, headers, body as text or
 * byte length). Nothing reaches the network.
 */

export interface Sent { method: string; url: string; headers: Record<string, string>; body: string; bytes: number }
export type Reply = { status: number; json?: unknown; headers?: Record<string, string> } | Error;

export function stubHttp(replies: Reply[]): { http: Http; sent: Sent[]; left: () => number } {
  const sent: Sent[] = [];
  const http: Http = async (url, init) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
    const body = init?.body;
    const bytes = body instanceof Uint8Array ? body.byteLength : typeof body === 'string' ? Buffer.byteLength(body) : 0;
    sent.push({ method: init?.method ?? 'GET', url, headers, body: typeof body === 'string' ? body : '', bytes });
    const next = replies.shift();
    if (!next) throw new Error(`no scripted reply for ${init?.method ?? 'GET'} ${url}`);
    if (next instanceof Error) throw next;
    const nullBody = next.status === 204 || next.status === 304;
    return new Response(next.json === undefined || nullBody ? null : JSON.stringify(next.json), { status: next.status, headers: next.headers });
  };
  return { http, sent, left: () => replies.length };
}

let passed = 0;
export async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed++;
  } catch (error) {
    process.stderr.write(`FAIL ${name}\n`);
    throw error;
  }
}
export const done = (): void => { process.stdout.write(`${passed} passed\n`); };
