import { getData, failureOfResponse } from '@/lib/net/loadError';
import { API_BASE_URL } from '@/lib/api-config';

/**
 * The activity log (backend controllers/activityController.ts, rules in
 * backend utils/activityRules.ts): a workspace's log for Settings > Activity
 * and one show's history for the Library. Newest first, paged by `before`.
 */

export type ActivityType = 'show' | 'take' | 'edit' | 'export' | 'review' | 'member' | 'setup' | 'live' | 'approval' | 'developer' | 'pack'
  | 'security' | 'connection' | 'billing' | 'brand' | 'publishing';

export interface ActivityEntry {
  id: string; action: string; type: ActivityType; actor: { id: string | null; name: string };
  target: { kind: string; id: string; name: string }; detail?: string; count: number; at: string; lastAt: string; projectId?: string;
  /** Audit log only: the country the request came from and the device. */
  from?: { country: string | null; device: string };
}

export interface ActivityPage { entries: ActivityEntry[]; next: string | null; people?: Array<{ id: string; name: string }>; days?: number }

export interface ActivityFilter { actor?: string; type?: ActivityType | ''; from?: string; to?: string }

export const TYPE_LABEL: Record<ActivityType, string> = {
  show: 'Shows', take: 'Takes', edit: 'Edits', export: 'Exports', review: 'Review links and comments', member: 'People',
  setup: 'Setups', live: 'Going live', approval: 'Approvals', developer: 'API keys and webhooks', pack: 'Show packs',
  security: 'Sign-ins and security', connection: 'Connections', billing: 'Billing', brand: 'Brand kits', publishing: 'Publishing and autopilot',
};

/** Kinds only owners and admins see, in the audit log (backend utils/activityRules.ts AUDIT_ONLY_TYPES). */
export const AUDIT_ONLY: readonly ActivityType[] = ['security', 'billing'];
export const MEMBER_TYPES = (Object.keys(TYPE_LABEL) as ActivityType[]).filter((t) => !AUDIT_ONLY.includes(t));
export const AUDIT_TYPES = Object.keys(TYPE_LABEL) as ActivityType[];

const pick = (b: Record<string, unknown>): ActivityPage | undefined =>
  (Array.isArray(b.entries)
    ? { entries: b.entries as ActivityEntry[], next: typeof b.next === 'string' ? b.next : null, ...(Array.isArray(b.people) ? { people: b.people as ActivityPage['people'] } : {}), ...(typeof b.days === 'number' ? { days: b.days } : {}) }
    : undefined);

function query(f: ActivityFilter, before?: string | null): string {
  const p = new URLSearchParams();
  if (f.actor) p.set('actor', f.actor);
  if (f.type) p.set('type', f.type);
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (before) p.set('before', before);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const loadWorkspaceActivity = (workspaceId: string, f: ActivityFilter, before?: string | null): Promise<ActivityPage> =>
  getData(`/api/workspaces/${encodeURIComponent(workspaceId)}/activity${query(f, before)}`, pick);

/** The audit log (owners and admins; backend controllers/auditController.ts). */
export const loadWorkspaceAudit = (workspaceId: string, f: ActivityFilter, before?: string | null): Promise<ActivityPage> =>
  getData(`/api/workspaces/${encodeURIComponent(workspaceId)}/audit${query(f, before)}`, pick);

/** Downloads the filtered audit log as CSV through the signed-in fetch. Throws a LoadError on failure. */
export async function downloadAuditCsv(workspaceId: string, f: ActivityFilter): Promise<void> {
  const r = await fetch(`${API_BASE_URL}/api/workspaces/${encodeURIComponent(workspaceId)}/audit.csv${query(f)}`, { credentials: 'include' });
  if (!r.ok) throw failureOfResponse(r);
  // Content-Disposition is not readable across origins (CORS); the same name as the server's (backend utils/auditRules.ts auditFileName).
  const name = `cue-audit-${workspaceId}-${new Date().toISOString().slice(0, 10)}.csv`;
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const loadShowActivity = (showId: string, before?: string | null): Promise<ActivityPage> =>
  getData(`/api/projects/${encodeURIComponent(showId)}/activity${query({}, before)}`, pick);
