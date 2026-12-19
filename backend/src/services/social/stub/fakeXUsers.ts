import { onReset, reply, type Req } from './fakeState';

/**
 * Fake X users lookup (SOCIAL_STUB only): GET /2/users/by/username/:name and
 * GET /2/users?ids= with user.fields=public_metrics. Any well-formed name is
 * an account, except names containing "missing" (X's "Could not find user"
 * error in a 200 answer). The id is derived from the name, so a lookup by id
 * finds the same account; each read grows its followers.
 */

const reads = new Map<string, number>();
const byId = new Map<string, string>();
onReset(() => { reads.clear(); byId.clear(); });

function hash(s: string): number {
  let h = 13;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

const NAME_RE = /^[A-Za-z0-9_]{1,15}$/;

function idOf(name: string): string {
  const id = `17${String(hash(name.toLowerCase())).padStart(17, '0')}`;
  byId.set(id, name);
  return id;
}

type Own = { id: string; username: string; name: string };

function user(name: string, own: Own): Record<string, unknown> {
  const isOwn = name.toLowerCase() === own.username.toLowerCase();
  const id = isOwn ? own.id : idOf(name);
  const n = (reads.get(id) ?? 0) + 1;
  reads.set(id, n);
  const base = (hash(name.toLowerCase()) % 40_000) + 2_000;
  return { id, username: name, name: isOwn ? own.name : `Stub ${name}`, public_metrics: { followers_count: base + n * 80, following_count: 300, post_count: 1200 + n * 3, listed_count: 12, like_count: 5000 } };
}

const missing = (value: string, param: string) => ({ value, detail: `Could not find user with ${param}: [${value}].`, title: 'Not Found Error', resource_type: 'user', parameter: param, type: 'https://api.x.com/2/problems/resource-not-found' });

/** null = not a users lookup. */
export function xUsers(req: Req, own: Own): Response | null {
  if (req.method !== 'GET') return null;
  const m = /^\/2\/users\/by\/username\/([^/]+)$/.exec(req.path);
  if (m) {
    const name = decodeURIComponent(m[1]);
    if (!NAME_RE.test(name) || /missing/i.test(name)) return reply(200, { errors: [missing(name, 'username')] });
    return reply(200, { data: user(name, own) });
  }
  if (req.path !== '/2/users') return null;
  const ids = (req.url.searchParams.get('ids') ?? '').split(',').filter(Boolean).slice(0, 100);
  const data: Array<Record<string, unknown>> = [];
  const errors: Array<Record<string, unknown>> = [];
  for (const id of ids) {
    const name = id === own.id ? own.username : byId.get(id);
    if (name) data.push(user(name, own)); else errors.push(missing(id, 'ids'));
  }
  return reply(200, { ...(data.length ? { data } : {}), ...(errors.length ? { errors } : {}) });
}
