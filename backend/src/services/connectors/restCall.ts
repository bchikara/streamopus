import { createHash } from 'crypto';
import { asRecord, ConnectorError, jsonOf, type Http } from './types';

/**
 * One authenticated JSON call to a tool's REST API (Jira, Asana, Notion,
 * Google Calendar), with the same error words everywhere: no answer, 429 and
 * 5xx are worth retrying (transient), 401 means refresh the token once (auth),
 * anything else comes back to the caller, which knows which 4xx answers mean
 * "not there" and which are a refusal.
 */

export interface CallOpts { method?: string; token: string; body?: unknown; headers?: Record<string, string> }
export interface Reply { status: number; body: Record<string, unknown>; list: unknown[] }

export async function callApi(http: Http, name: string, url: string, o: CallOpts): Promise<Reply> {
  const headers: Record<string, string> = { accept: 'application/json', authorization: `Bearer ${o.token}`, ...(o.headers ?? {}) };
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await http(url, { method: o.method ?? 'GET', headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) });
  } catch {
    throw new ConnectorError('transient', `${name} did not answer. Try again in a moment.`);
  }
  const raw = await jsonOf(res);
  if (res.status === 401) throw new ConnectorError('auth', `${name} did not accept Cue’s access.`, 401);
  if (res.status === 429 || res.status >= 500) throw new ConnectorError('transient', `${name} is busy. Try again in a moment.`, res.status);
  return { status: res.status, body: asRecord(raw), list: Array.isArray(raw) ? raw : [] };
}

/** A refusal in plain words, with what the tool said when it said something. */
export function refused(name: string, status: number, said: string): ConnectorError {
  return new ConnectorError('fatal', said ? `${name} refused: ${said.slice(0, 200)}` : `${name} refused the request.`, status);
}

export const ok = (status: number): boolean => status >= 200 && status < 300;

/** A short, fixed reference for one action row: the same on every retry, different across rows. */
export function refOf(actionId: string): string {
  return createHash('sha256').update(`cue-agent-action:${actionId}`).digest('hex').slice(0, 16);
}
