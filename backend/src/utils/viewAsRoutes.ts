/**
 * The only requests a "view as user" sign-in may make (security review
 * 2026-12-10): staff look at the screens a person sees, so support can answer
 * "what does my account show". Anything else, any method, is refused with 403
 * "Not available while viewing as this person" (middleware/viewAsGuard.ts).
 * An allowlist, not a denylist, so a new route is closed until someone adds it
 * here on purpose. Left out on purpose: OAuth callbacks, unsubscribe and verify
 * links, downloads and exports (user/export, content-export parts, CSVs, clip
 * and export downloads), anything that shows a secret or a link holder's token
 * (shares, invite links, overlay links), live studio state, third-party lists
 * read with the person's token (connector targets, CRM lists), public token
 * pages (review, watch, register), server-wide status that pings services
 * (ai-providers, status, session presence), and the admin console itself.
 * Pure: no imports. The handlers behind these still run inside the read-only
 * store (startup/readOnlyGuard.ts), so a side effect a read forgot is refused.
 */

const ID = '[A-Za-z0-9_.:-]{1,128}';

const READS: readonly string[] = [
  '/api/auth/(me|view-as|sign-in-methods)',
  '/api/user/profile', `/api/user/avatar/${ID}`,
  '/api/workspaces', `/api/workspaces/${ID}/(members|activity|meeting-policy|chat-words)`,
  '/api/projects', `/api/projects/${ID}/activity`,
  '/api/sessions', `/api/sessions/${ID}`, `/api/sessions/${ID}/(recap|roles|recording-mode)`,
  '/api/series', `/api/series/${ID}`,
  `/api/recordings/${ID}/(transcript|markers|chapters|metadata|repurpose|multitrack)`,
  '/api/library', `/api/library/${ID}`,
  '/api/usage', '/api/billing', '/api/billing/plans', '/api/payouts',
  '/api/notifications', '/api/notifications/settings', '/api/onboarding', '/api/analytics/preference',
  '/api/trash', '/api/content-exports', '/api/comments', `/api/approvals/${ID}/${ID}`,
  '/api/social/(platforms|accounts|health|schedule|sources|posts|publisher|publisher/drafts|publisher/log|insights|insights/scoring|audience|competitors)',
  `/api/social/posts/${ID}`, `/api/social/insights/(posts|recordings)/${ID}`,
  '/api/engage/(status|comments|log|sentiment)', `/api/engage/comments/${ID}`,
  '/api/edits', '/api/edits/all', `/api/edits/${ID}`, `/api/edits/${ID}/(exports|versions)`,
  `/api/exports/${ID}`,
  '/api/clips', '/api/clips/(presets|moments)', `/api/clips/${ID}`,
  '/api/setups', `/api/setups/assets/${ID}`, '/api/brands', '/api/templates', '/api/packs',
  '/api/caption-styles', '/api/edit-templates', '/api/edit-looks', '/api/edit-sounds', '/api/assets',
  '/api/podcasts', '/api/podcasts/meta', `/api/podcasts/${ID}`, `/api/podcasts/${ID}/distribution`,
  '/api/meetings', `/api/meetings/${ID}`, `/api/meetings/${ID}/notes`,
  `/api/webinars/session/${ID}`, `/api/webinars/session/${ID}/(registrants|analytics|certificates|audience)`,
  '/api/developer/(keys|webhooks)', `/api/developer/webhooks/${ID}/deliveries`,
  '/api/connectors', '/api/crm', '/api/alert-sources',
  '/api/ai-activity', '/api/ai-avatars', '/api/ai-avatars/videos', '/api/voices/clones',
  `/api/stream/(track|thumbnail|poster)/${ID}`, `/api/thumbnails/file/${ID}`,
  '/api/support/threads', `/api/support/threads/${ID}`,
  `/uploads/${ID}/${ID}`,
];

const ALLOWED = new RegExp(`^(${READS.join('|')})$`);
/** Named routes the id patterns above would also match: presence asks LiveKit. */
const NOT_READS = new Set(['/api/sessions/presence']);
const READ_METHODS = new Set(['GET', 'HEAD']);
/** The only writes a view-as session may send: ending it, and the refresh that hands the staff member's own sign-in back. */
const EXITS = new Set(['/api/auth/view-as/end', '/api/auth/refresh']);

/** The path as routed: no query, no trailing slash; null when it could mean something else (dot segments, encoded slashes). */
export function routedPath(path: string): string | null {
  const p = path.split('?')[0].replace(/\/+$/, '') || '/';
  if (/\/\.{1,2}(\/|$)|%2e|%2f|%5c|\\|\/\//i.test(p)) return null;
  return p;
}

/** Whether a view-as request may go through: an allowlisted read, a CORS preflight, or one of the two ways out. */
export function viewAsMayRequest(method: string, path: string): boolean {
  const m = method.toUpperCase();
  const p = routedPath(path);
  if (m === 'OPTIONS') return true;
  if (!p) return false;
  if (READ_METHODS.has(m)) return ALLOWED.test(p) && !NOT_READS.has(p.toLowerCase());
  return m === 'POST' && EXITS.has(p);
}

/** Whether the request is one of the two ways out (they write: the audit line, the staff member's own sign-in). */
export function isViewAsExit(method: string, path: string): boolean {
  const p = routedPath(path);
  return method.toUpperCase() === 'POST' && p !== null && EXITS.has(p);
}
