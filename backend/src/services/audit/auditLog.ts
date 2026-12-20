import mongoose from 'mongoose';
import { Activity } from '../../models/Activity';
import { Workspace } from '../../models/Workspace';
import { activityFilter, type ActivityAction, type ActivityQuery } from '../../utils/activityRules';
import type { ActivityTargetKind } from '../../models/Activity';
import { AUDIT_DAYS, auditCsv, auditWindowStart, MAX_EXPORT_ROWS } from '../../utils/auditRules';
import { actorsOf, namesOf, recordActivity, viewActivity, type ActivityView, type Row } from '../activity';
import { memberContext, WorkspaceError } from '../workspaceMembers';
import { currentWorkspace, type WorkspaceLean } from '../workspaceAccess';
import { planFor } from '../usage';
import type { PlanId } from '../../config/plans';
import type { OwnedDoc } from '../../utils/workspaceRoles';

/**
 * The workspace audit log (adv-audit-logs). It reads the one activity log
 * (models/Activity.ts) for owners and admins: every type, where each line
 * came from, and only as far back as the plan allows (utils/auditRules.ts).
 * Nothing here writes or changes a line except recording the export itself;
 * there is no route that edits or deletes one (append-only).
 *
 * Writing: security and admin changes call auditInWorkspace / auditForUser /
 * auditInCurrent below, which are recordActivity (never throws, never awaited).
 */

type Id = mongoose.Types.ObjectId;

export interface AuditContext { ws: WorkspaceLean; plan: PlanId; since: Date }

/** Owners and admins of the workspace only; anyone else 404 (not a member) or 403. */
export async function auditContext(workspaceId: string, userId: string, now = new Date()): Promise<AuditContext> {
  const { ws, role } = await memberContext(workspaceId, userId);
  if (role !== 'owner' && role !== 'admin') throw new WorkspaceError(403, 'Only the owner and admins can see the audit log.');
  const plan = (await planFor(String(ws.ownerId))).id;
  return { ws, plan, since: auditWindowStart(plan, now) };
}

export interface AuditEntry extends ActivityView { from?: { country: string | null; device: string } }

function withOrigin(view: ActivityView, row: Row): AuditEntry {
  return row.from ? { ...view, from: { country: row.from.country ?? null, device: row.from.device ?? '' } } : view;
}

async function rowsOf(ctx: AuditContext, q: ActivityQuery, limit: number): Promise<Row[]> {
  const filter = activityFilter({ workspaceId: ctx.ws._id }, { ...q, since: ctx.since }, (s) => new mongoose.Types.ObjectId(s));
  return Activity.find(filter).sort({ _id: -1 }).limit(limit).lean<Row[]>();
}

export interface AuditPage { entries: AuditEntry[]; next: string | null; days: number; since: string; people?: Array<{ id: string; name: string }> }

export async function listAudit(ctx: AuditContext, q: ActivityQuery, userId: string): Promise<AuditPage> {
  const rows = await rowsOf(ctx, q, q.limit + 1);
  const page = rows.slice(0, q.limit);
  const names = await namesOf(page);
  const viewer = { userId, managesPeople: true };
  return {
    entries: page.map((r) => withOrigin(viewActivity(r, names, viewer), r)),
    next: rows.length > q.limit ? String(page[page.length - 1]._id) : null,
    days: AUDIT_DAYS[ctx.plan], since: ctx.since.toISOString(),
    ...(q.before ? {} : { people: await actorsOf(ctx.ws._id) }),
  };
}

/** The filtered log as CSV, newest first, up to MAX_EXPORT_ROWS; the download itself goes in the log. */
export async function exportAudit(ctx: AuditContext, q: ActivityQuery, userId: string): Promise<{ csv: string; rows: number }> {
  const rows = await rowsOf(ctx, { ...q, before: null }, MAX_EXPORT_ROWS + 1);
  const kept = rows.slice(0, MAX_EXPORT_ROWS);
  const names = await namesOf(kept);
  const viewer = { userId, managesPeople: true };
  const lines = kept.map((r) => {
    const v = viewActivity(r, names, viewer);
    return { at: v.at, actor: v.actor.name, action: v.action, targetKind: v.target.kind, targetName: v.target.name, detail: v.detail, count: v.count, country: r.from?.country ?? null, device: r.from?.device, via: r.via ?? 'person', agentRunId: r.agentRunId };
  });
  void recordActivity({ actorId: userId, action: 'audit.exported', target: { kind: 'audit', id: ctx.ws._id, name: ctx.ws.name }, where: { workspaceId: ctx.ws._id }, detail: `${kept.length} lines` });
  return { csv: auditCsv(lines, rows.length > MAX_EXPORT_ROWS), rows: kept.length };
}

// ---- Writing --------------------------------------------------------------

export interface AuditTarget { kind: ActivityTargetKind; id: unknown; name?: string }

/** One audit line in a known workspace. */
export function auditInWorkspace(actorId: string | null, workspaceId: unknown, action: ActivityAction, target: AuditTarget, detail?: string): void {
  void recordActivity({ actorId, action, target, where: { workspaceId }, ...(detail ? { detail } : {}) });
}

/** One audit line in the person's current workspace (connections, billing: things done "in" the workspace they have open). */
export function auditInCurrent(actorId: string, action: ActivityAction, target: AuditTarget, detail?: string): void {
  void (async () => {
    const { ws } = await currentWorkspace(actorId);
    auditInWorkspace(actorId, ws._id, action, target, detail);
  })().catch(() => undefined);
}

/**
 * One line in every workspace the person belongs to (their own included), for
 * what is about the account rather than one workspace: sign-ins and two-step.
 * Each team's owners and admins see their members' sign-ins (Slack, GitHub).
 */
export function auditForUser(userId: string, action: ActivityAction, detail?: string, by?: { actorId: null; actorName: string }): void {
  void (async () => {
    if (!mongoose.Types.ObjectId.isValid(userId)) return;
    const uid = new mongoose.Types.ObjectId(userId);
    const spaces = await Workspace.find({ $or: [{ 'members.userId': uid }, { ownerId: uid }] }).select('_id').limit(50).lean<Array<{ _id: Id }>>();
    for (const ws of spaces) {
      void recordActivity({
        actorId: by ? null : userId, ...(by ? { actorName: by.actorName } : {}), action,
        target: { kind: 'account', id: userId, name: by ? 'a member' : 'their account' }, where: { workspaceId: ws._id }, ...(detail ? { detail } : {}),
      });
    }
  })().catch(() => undefined);
}

/** One audit line in the workspace a document lives in (a brand kit, a setup). */
export function auditOnDoc(actorId: string, doc: OwnedDoc, action: ActivityAction, target: AuditTarget, detail?: string): void {
  void recordActivity({ actorId, action, target, where: { doc }, ...(detail ? { detail } : {}) });
}
