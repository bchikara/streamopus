/**
 * The only internal routes an "Ask Cue" agent sign-in may call
 * (services/agent/tools/). A second lock beside the tool catalog: even a
 * bug in a tool cannot reach account, billing, member, key or delete routes
 * with the agent's sign-in. middleware/authMiddleware.ts refuses any other
 * route for a token that carries `agt`; services/agent/__checks__ pins that
 * every catalog tool's calls are on this list and nothing else is.
 *
 * Confirm-only routes (posting, approving a Publisher draft) are listed:
 * the agent's sign-in reaches them only when the person pressed Approve on
 * the preview (services/agent/confirm.ts redeems the click, then makes the
 * call with the run's sign-in so the audit log says an agent did it).
 */

const ID = '[a-f0-9]{24}';

export const AGENT_ROUTES: ReadonlyArray<{ method: 'GET' | 'POST'; path: RegExp }> = [
  { method: 'GET', path: /^\/api\/library$/ },
  { method: 'GET', path: new RegExp(`^/api/recordings/${ID}/transcript$`) },
  { method: 'GET', path: /^\/api\/clips$/ },
  { method: 'POST', path: /^\/api\/clips\/detect$/ },
  { method: 'POST', path: /^\/api\/clips\/selection$/ },
  { method: 'POST', path: new RegExp(`^/api/clips/${ID}/render$`) },
  { method: 'GET', path: /^\/api\/social\/accounts$/ },
  { method: 'GET', path: /^\/api\/social\/compose$/ },
  { method: 'GET', path: /^\/api\/social\/posts$/ },
  { method: 'GET', path: /^\/api\/social\/best-times$/ },
  { method: 'GET', path: /^\/api\/social\/insights$/ },
  { method: 'GET', path: /^\/api\/social\/publisher\/drafts$/ },
  { method: 'POST', path: /^\/api\/social\/posts$/ },
  { method: 'POST', path: new RegExp(`^/api/social/publisher/drafts/${ID}/approve$`) },
];

/** Whether an agent sign-in may call this method and path (the path without its query). */
export function agentMayCall(method: string, path: string): boolean {
  const p = path.split('?')[0].replace(/\/+$/, '') || '/';
  return AGENT_ROUTES.some((r) => r.method === method.toUpperCase() && r.path.test(p));
}

/** Loopback addresses: the agent calls its own server, never through a proxy. */
export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/** An agent sign-in (`agt`) holds only from this server itself and only on the agent's routes; any other sign-in is unaffected. */
export function agentSignInHolds(decoded: { agt?: string }, req: { method: string; originalUrl: string; socket?: { remoteAddress?: string } }): boolean {
  if (!decoded.agt) return true;
  return isLoopback(req.socket?.remoteAddress) && agentMayCall(req.method, req.originalUrl);
}
