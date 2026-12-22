/**
 * The workspace activity log, the rules only (no database): which actions
 * exist and which group ("type") each belongs to, which ones fold into one
 * entry per working session, how a list request is read, and what a member
 * who does not manage people may see of an entry. services/activity.ts
 * applies them; __checks__/activity-rules.check.ts pins them.
 *
 * Patterns: Figma's and Linear's workspace audit logs (who, what, when, on
 * what; filter by person, type and date) and Google Docs' version history,
 * which folds a run of saves by one person into one entry.
 */

export const ACTIVITY_ACTIONS = [
  'show.created', 'show.renamed', 'show.deleted', 'show.restored', 'show.purged',
  // The Trash for sessions, posts not yet out and meetings (agent-soft-delete): deleted = moved to the Trash.
  'session.deleted', 'session.restored', 'session.purged',
  'post.deleted', 'post.restored', 'post.purged',
  'meeting.deleted', 'meeting.restored', 'meeting.purged',
  'take.created', 'take.renamed', 'take.deleted', 'take.restored', 'take.purged',
  'edit.created', 'edit.renamed', 'edit.saved', 'edit.deleted', 'edit.restored', 'edit.purged',
  'export.created', 'export.downloaded', 'export.deleted',
  'review_link.created', 'review_link.revoked', 'comment.resolved', 'comment.reopened',
  'member.invited', 'member.joined', 'member.removed', 'member.left', 'member.role_changed', 'member.owner_changed',
  'workspace.settings',
  'setup.created', 'setup.changed', 'setup.deleted', 'template.shared', 'template.removed',
  'live.started', 'live.ended', 'live.chat_deleted', 'live.tts_spoken',
  'approval.requested', 'approval.approved', 'approval.changes_requested', 'approval.withdrawn', 'approval.reopened',
  'api_key.created', 'api_key.revoked', 'api_key.rolled',
  'webhook.created', 'webhook.deleted', 'webhook.secret_rolled', 'webhook.disabled',
  'pack.imported', 'pack.version_added', 'pack.disabled', 'pack.enabled', 'pack.deleted', 'pack.setup_updated', 'pack.exported', 'pack.built',
  // Audit log (adv-audit-logs, utils/auditRules.ts): security and admin changes. Lines of the types in
  // AUDIT_ONLY_TYPES are shown only in the owners' and admins' audit log, never in the members' Activity.
  'account.signed_in', 'account.sign_in_refused',
  'two_step.enabled', 'two_step.disabled', 'two_step.recovery_codes', 'two_step.reset',
  'sso.configured', 'sso.tested', 'sso.enabled', 'sso.disabled', 'sso.domain_added', 'sso.domain_verified', 'sso.domain_removed', 'sso.domain_unverified', 'sso.required', 'sso.not_required',
  'scim.token_created', 'scim.token_rotated', 'scim.token_revoked',
  'scim.user_created', 'scim.user_updated', 'scim.user_deactivated', 'scim.user_reactivated', 'scim.user_deleted', 'scim.role_changed',
  'audit.exported',
  'connection.added', 'connection.removed',
  'billing.checkout', 'billing.cancelled', 'billing.reactivated', 'billing.portal',
  'brand_kit.created', 'brand_kit.changed', 'brand_kit.deleted',
  // White label and custom domains (adv-white-label, adv-cdn-custom; services/customDomains/admin.ts).
  'white_label.on', 'white_label.off', 'white_label.changed', 'domain.added', 'domain.verified', 'domain.unverified', 'domain.removed',
  'content_export.requested',
  'publishing.settings', 'autopilot.on', 'autopilot.off',
  // Show guests and access requests (services/access/).
  'guest.added', 'guest.changed', 'guest.removed', 'access.requested', 'access.approved', 'access.denied',
  // Ask Cue (services/agent/audit.ts): each write an agent run made or prepared, and the person's decision on a prepared action.
  'agent.tool_called', 'agent.action_approved', 'agent.action_declined',
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

/**
 * Who or what made a change (agent-actor-audit): a person's own click, an
 * autopilot worker, an Ask Cue agent run acting as the person (with its run
 * id), or an API key acting as its maker. The person is always the actor;
 * `via` says how.
 */
export const ACTIVITY_VIA = ['person', 'autopilot', 'agent', 'api_key'] as const;
export type ActivityVia = (typeof ACTIVITY_VIA)[number];

export const ACTIVITY_TYPES = ['show', 'take', 'edit', 'export', 'review', 'member', 'setup', 'live', 'approval', 'developer', 'pack', 'security', 'connection', 'billing', 'brand', 'publishing'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

const TYPE_BY_PREFIX: Record<string, ActivityType> = {
  show: 'show', session: 'show', meeting: 'show', post: 'publishing', take: 'take', edit: 'edit', export: 'export', review_link: 'review', comment: 'review',
  member: 'member', workspace: 'member', setup: 'setup', template: 'setup', live: 'live', approval: 'approval', api_key: 'developer', webhook: 'developer', pack: 'pack',
  account: 'security', two_step: 'security', sso: 'security', scim: 'security', audit: 'security', connection: 'connection', billing: 'billing',
  brand_kit: 'brand', white_label: 'brand', domain: 'security', content_export: 'export', publishing: 'publishing', autopilot: 'publishing', agent: 'publishing',
  guest: 'member', access: 'member',
};

/**
 * Types shown only in the audit log (owners and admins): sign-ins, two-step,
 * single sign-on and billing are about people's accounts and money, not the
 * team's work, so the members' Activity leaves them out.
 */
export const AUDIT_ONLY_TYPES: readonly ActivityType[] = ['security', 'billing'];
export const isAuditOnly = (action: ActivityAction): boolean => AUDIT_ONLY_TYPES.includes(typeOf(action));

export const isActivityAction = (v: unknown): v is ActivityAction => typeof v === 'string' && (ACTIVITY_ACTIONS as readonly string[]).includes(v);
export const isActivityType = (v: unknown): v is ActivityType => typeof v === 'string' && (ACTIVITY_TYPES as readonly string[]).includes(v);

/** The group an action is filtered under. */
export function typeOf(action: ActivityAction): ActivityType {
  return TYPE_BY_PREFIX[action.split('.')[0]] ?? 'show';
}

/** Every action of a type, for the list filter. */
export function actionsOfType(type: ActivityType): ActivityAction[] {
  return ACTIVITY_ACTIONS.filter((a) => typeOf(a) === type);
}

/**
 * Actions that happen many times while someone works (autosave in the editor,
 * the scene editor saving a setup). One entry stands for a working session:
 * a save within SESSION_GAP_MS of the same person's last save of the same
 * thing extends that entry instead of adding one.
 */
export const DEBOUNCED: ReadonlySet<ActivityAction> = new Set(['edit.saved', 'setup.changed', 'export.downloaded']);
export const SESSION_GAP_MS = 30 * 60 * 1000;

/** Actions that can only happen once per thing (a take is created once, even when every participant's upload says so). */
export const ONCE: ReadonlySet<ActivityAction> = new Set(['take.created']);

/** Entries are kept a year (docs/legal/DATA_RETENTION.md), then removed by the TTL index. */
export const ACTIVITY_TTL_SECONDS = 365 * 24 * 3600;

export interface PrevEntry { actorId: string | null; action: ActivityAction; targetId: string; lastAt: Date }
export interface NextEntry { actorId: string | null; action: ActivityAction; targetId: string; at: Date }

/** Should this new entry extend the previous one (same person, same thing, same debounced action, within the gap)? */
export function foldsInto(prev: PrevEntry | null, next: NextEntry, gapMs = SESSION_GAP_MS): boolean {
  if (!prev || !DEBOUNCED.has(next.action)) return false;
  if (prev.action !== next.action || prev.targetId !== next.targetId) return false;
  if (!prev.actorId || prev.actorId !== next.actorId) return false;
  const since = next.at.getTime() - prev.lastAt.getTime();
  return since >= 0 && since <= gapMs;
}

// ---- Reading the log ------------------------------------------------------

export const PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;

export interface ActivityQuery {
  actor: string | null;
  type: ActivityType | null;
  from: Date | null;
  to: Date | null;
  /** The last id of the previous page (newest first). */
  before: string | null;
  limit: number;
  /** Set by the server, never by the query: types to leave out (the members' Activity leaves out AUDIT_ONLY_TYPES). */
  exclude?: readonly ActivityType[];
  /** Set by the server: the oldest time this reader may see (the audit log's plan window). */
  since?: Date | null;
}

const OBJECT_ID = /^[0-9a-f]{24}$/i;

/** A date from the query: YYYY-MM-DD (the whole day, in UTC) or a full ISO time. */
function dateOf(v: unknown, endOfDay: boolean): Date | null {
  if (typeof v !== 'string' || !v || v.length > 40) return null;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(v);
  const d = new Date(day ? `${v}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z` : v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The list request as the server uses it. Anything it does not understand is ignored rather than refused. */
export function parseActivityQuery(q: Record<string, unknown>): ActivityQuery {
  const n = typeof q.limit === 'string' ? Number.parseInt(q.limit, 10) : NaN;
  return {
    actor: typeof q.actor === 'string' && OBJECT_ID.test(q.actor) ? q.actor : null,
    type: isActivityType(q.type) ? q.type : null,
    from: dateOf(q.from, false),
    to: dateOf(q.to, true),
    before: typeof q.before === 'string' && OBJECT_ID.test(q.before) ? q.before : null,
    limit: Number.isFinite(n) && n > 0 ? Math.min(n, MAX_PAGE_SIZE) : PAGE_SIZE,
  };
}

/**
 * The Mongo filter for one scope (a workspace or one show) and the query.
 * `id` builds an ObjectId; the scope comes from the caller's access check,
 * never from the query.
 */
export function activityFilter<Id>(scope: { workspaceId: Id } | { projectId: Id }, q: ActivityQuery, id: (s: string) => Id): Record<string, unknown> {
  const filter: Record<string, unknown> = { ...scope };
  if (q.actor) filter.actorId = id(q.actor);
  const excluded = new Set(q.exclude ?? []);
  if (q.type && !excluded.has(q.type)) filter.action = { $in: actionsOfType(q.type) };
  else if (q.type) filter.action = { $in: [] };
  else if (excluded.size) filter.action = { $nin: ACTIVITY_ACTIONS.filter((a) => excluded.has(typeOf(a))) };
  const from = q.since && (!q.from || q.since > q.from) ? q.since : q.from;
  if (from || q.to) filter.at = { ...(from ? { $gte: from } : {}), ...(q.to ? { $lte: q.to } : {}) };
  if (q.before) filter._id = { $lt: id(q.before) };
  return filter;
}

/**
 * Invites name an email address; pending invites (and their addresses) are
 * only for the people who manage the team, so everyone else sees "someone".
 * Webhook endpoints are managed by owners and admins only, so everyone else
 * sees "an endpoint" instead of its host.
 */
export function visibleTargetName(action: ActivityAction, name: string, managesPeople: boolean): string {
  if (action === 'member.invited' && !managesPeople) return 'someone';
  if (action.startsWith('webhook.') && !managesPeople) return 'an endpoint';
  return name;
}

export interface Viewer { userId: string; managesPeople: boolean }

/**
 * What a viewer may see of an entry's name and detail. Owners and admins see
 * everything. Everyone else: invites say "someone"; another person's API key
 * entry says "an API key" with no detail (its name and permissions are that
 * person's business); webhook entries say "an endpoint" with no detail
 * (only owners and admins manage webhooks). Key material and full endpoint
 * addresses are never written into a line in the first place.
 */
export function visibleEntry(e: { action: ActivityAction; name: string; detail?: string; actorId: string | null }, viewer: Viewer): { name: string; detail?: string } {
  if (viewer.managesPeople) return { name: e.name, ...(e.detail ? { detail: e.detail } : {}) };
  if (e.action.startsWith('api_key.') && e.actorId !== viewer.userId) return { name: 'an API key' };
  if (e.action.startsWith('webhook.')) return { name: 'an endpoint' };
  return { name: visibleTargetName(e.action, e.name, false), ...(e.detail ? { detail: e.detail } : {}) };
}

/**
 * The name a webhook endpoint goes by in the log: its host only. The path
 * and query of a receiver's address often carry its own secret (Zapier,
 * Slack and Make put one there), and log lines never hold secrets.
 */
export function endpointLogName(url: string): string {
  try { return new URL(url).host; } catch { return 'an endpoint'; }
}
