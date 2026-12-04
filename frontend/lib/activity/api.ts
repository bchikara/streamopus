import { getData } from '@/lib/net/loadError';

/**
 * The activity log (backend controllers/activityController.ts, rules in
 * backend utils/activityRules.ts): a workspace's log for Settings > Activity
 * and one show's history for the Library. Newest first, paged by `before`.
 */

export type ActivityType = 'show' | 'take' | 'edit' | 'export' | 'review' | 'member' | 'setup' | 'live' | 'approval' | 'developer' | 'pack';

export interface ActivityEntry {
  id: string; action: string; type: ActivityType; actor: { id: string | null; name: string };
  target: { kind: string; id: string; name: string }; detail?: string; count: number; at: string; lastAt: string; projectId?: string;
}

export interface ActivityPage { entries: ActivityEntry[]; next: string | null; people?: Array<{ id: string; name: string }> }

export interface ActivityFilter { actor?: string; type?: ActivityType | ''; from?: string; to?: string }

export const TYPE_LABEL: Record<ActivityType, string> = {
  show: 'Shows', take: 'Takes', edit: 'Edits', export: 'Exports', review: 'Review links and comments', member: 'People',
  setup: 'Setups', live: 'Going live', approval: 'Approvals', developer: 'API keys and webhooks', pack: 'Show packs',
};

const pick = (b: Record<string, unknown>): ActivityPage | undefined =>
  (Array.isArray(b.entries)
    ? { entries: b.entries as ActivityEntry[], next: typeof b.next === 'string' ? b.next : null, ...(Array.isArray(b.people) ? { people: b.people as ActivityPage['people'] } : {}) }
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

export const loadShowActivity = (showId: string, before?: string | null): Promise<ActivityPage> =>
  getData(`/api/projects/${encodeURIComponent(showId)}/activity${query({}, before)}`, pick);
