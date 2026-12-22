import { canonicalPath, routeRegex } from './routePath';
/**
 * The only internal routes an "Ask Cue" agent sign-in may call
 * (services/agent/tools/). A second lock beside the tool catalog: even a
 * bug in a tool cannot reach account, billing, member, key or delete routes
 * with the agent's sign-in. middleware/authMiddleware.ts refuses any other
 * route for a token that carries `agt`; services/agent/__checks__ pins that
 * every catalog tool's calls are on this list and nothing else is.
 *
 * Confirm-only routes (posting, approving a Publisher draft, sending a group
 * of comment replies) are listed:
 * the agent's sign-in reaches them only when the person pressed Approve on
 * the preview (services/agent/confirm.ts redeems the click, then makes the
 * call with the run's sign-in so the audit log says an agent did it).
 */

const ID = '[a-f0-9]{24}';

export const AGENT_ROUTES: ReadonlyArray<{ method: 'GET' | 'POST'; path: RegExp; confirmOnly?: true }> = [
  { method: 'GET', path: routeRegex(String.raw`^\/api\/library$`) },
  { method: 'GET', path: routeRegex(`^/api/recordings/${ID}/transcript$`) },
  { method: 'GET', path: routeRegex(String.raw`^\/api\/clips$`) },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/clips\/detect$`) },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/clips\/selection$`) },
  { method: 'POST', path: routeRegex(`^/api/clips/${ID}/render$`) },
  { method: 'GET', path: routeRegex(String.raw`^\/api\/social\/accounts$`) },
  { method: 'GET', path: routeRegex(String.raw`^\/api\/social\/compose$`) },
  { method: 'GET', path: routeRegex(String.raw`^\/api\/social\/posts$`) },
  { method: 'GET', path: routeRegex(String.raw`^\/api\/social\/best-times$`) },
  { method: 'GET', path: routeRegex(String.raw`^\/api\/social\/insights$`) },
  { method: 'GET', path: routeRegex(String.raw`^\/api\/social\/publisher\/drafts$`) },
  // Comment triage (agent-job-comment-triage): read the inbox, draft a reply (a draft stays in Cue).
  { method: 'GET', path: routeRegex(String.raw`^\/api\/engage\/comments$`) },
  { method: 'GET', path: routeRegex(`^/api/engage/comments/${ID}$`) },
  { method: 'POST', path: routeRegex(`^/api/engage/comments/${ID}/draft$`) },
  // Episode clean up (agent-job-episode-cleanup): edits of a take, editor proposals, applying named ones (never PUT), an export.
  { method: 'GET', path: routeRegex(String.raw`^\/api\/edits$`) },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/edits$`) },
  { method: 'POST', path: routeRegex(`^/api/edits/${ID}/assist$`) },
  { method: 'POST', path: routeRegex(`^/api/edits/${ID}/assist/${ID}/apply$`) },
  { method: 'POST', path: routeRegex(`^/api/edits/${ID}/exports$`) },
  // Confirm-only: an agent sign-in reaches these only with `agc`, the approval the person redeemed, and only for its own call (services/agent/confirmGate.ts).
  { method: 'POST', path: routeRegex(String.raw`^\/api\/social\/posts$`), confirmOnly: true },
  { method: 'POST', path: routeRegex(`^/api/social/publisher/drafts/${ID}/approve$`), confirmOnly: true },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/engage\/replies\/send$`), confirmOnly: true },
];

/** Matched the way Express routes (utils/routePath.ts), so case or a trailing slash never changes the answer. */
const pathOf = canonicalPath;

/** Whether an agent sign-in may call this method and path (the path without its query). */
export function agentMayCall(method: string, path: string): boolean {
  return AGENT_ROUTES.some((r) => r.method === method.toUpperCase() && r.path.test(pathOf(path)));
}

/** A route an agent sign-in reaches only with a redeemed approval (`agc`). */
export function confirmOnlyRoute(method: string, path: string): boolean {
  return AGENT_ROUTES.some((r) => r.confirmOnly && r.method === method.toUpperCase() && r.path.test(pathOf(path)));
}

/** Loopback addresses: the agent calls its own server, never through a proxy. */
export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/** An agent sign-in (`agt`) holds only from this server itself and only on the agent's routes; any other sign-in is unaffected. */
export function agentSignInHolds(decoded: { agt?: string; agc?: string }, req: { method: string; originalUrl: string; socket?: { remoteAddress?: string } }): boolean {
  if (!decoded.agt) return true;
  if (!isLoopback(req.socket?.remoteAddress) || !agentMayCall(req.method, req.originalUrl)) return false;
  // The approval sign-in is for its one call: no other route, and a confirm-only route never without it.
  return decoded.agc ? confirmOnlyRoute(req.method, req.originalUrl) : !confirmOnlyRoute(req.method, req.originalUrl);
}
