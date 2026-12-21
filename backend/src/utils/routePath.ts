/**
 * A request path the way Express routes it, for every gate that matches
 * paths itself (middleware/guestAiGate.ts, utils/agentRoutes.ts,
 * services/agent/confirmGate.ts). Express routing is case-insensitive and
 * non-strict by default, so `/API/Clips/Detect` and `/api/clips/detect/`
 * reach the same handler as `/api/clips/detect`; a gate that compared the raw
 * path would let those variants past it (security review 2026-12-20). Pure.
 */

/** No query, duplicate slashes collapsed, no trailing slash, lower case. */
export function canonicalPath(path: string): string {
  const p = path.split('?')[0].replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
  return p.toLowerCase();
}

/** A gate's route pattern made to match as Express routes: case-insensitive, an optional trailing slash. */
export function routeRegex(source: string): RegExp {
  return new RegExp(source.replace(/\$$/, '/?$'), 'i');
}
