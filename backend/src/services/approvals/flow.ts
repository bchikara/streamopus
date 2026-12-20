import mongoose from 'mongoose';
import { Approval, MAX_HISTORY, type ApprovalKind, type IApprovalEvent } from '../../models/Approval';
import { ShareLink } from '../../models/ShareLink';
import User from '../../models/User';
import { Recording } from '../../models/Project';
import {
  applyDecision, approverVerdict, APPROVER_ROLES, canRequest, cleanDue, cleanNote, decideVerdict, isDecision, isLocked, reopenVerdict,
  requestVerdict, startRound, STATUS_LABEL, withdrawVerdict, type ApprovalState, type ApprovalStatus, type DecideActor, type Verdict,
} from '../../utils/approvalRules';
import type { WorkspaceRole } from '../../utils/workspaceRoles';
import { projectAccess } from '../workspaceAccess';
import { recordActivity } from '../activity';
import { approvalRow, approvalTarget, roleOf, stateOf, workspaceRules, type ApprovalRow, type ApprovalTarget, type WorkspaceRules } from './target';
import { notifyDecided, notifyRequested } from './notify';

/**
 * Asking for approval and deciding on it (utils/approvalRules.ts has the
 * rules). Every function checks the caller's access to the show first: not
 * able to see it is 404, so ids cannot be probed. Writes are conditional on
 * the row being unchanged since it was read, so two approvers deciding at
 * the same moment cannot overwrite each other (the second is asked to try
 * again).
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string): Id => new mongoose.Types.ObjectId(v);

export class ApprovalError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
function fail(status: number, message: string): never { throw new ApprovalError(status, message); }
function check(v: Verdict): void { if (!v.ok) fail(v.status, v.message); }

interface Loaded { t: ApprovalTarget; ws: WorkspaceRules | null; role: WorkspaceRole; row: ApprovalRow | null; state: ApprovalState; guest: boolean }

/** The target, the caller's role over its show, and its approval. 404 when the caller cannot see it. */
export async function loadFor(userId: string, kind: unknown, id: unknown): Promise<Loaded> {
  const t = await approvalTarget(kind, id);
  const access = t ? await projectAccess(userId, t.projectId, 'view') : null;
  if (!t || !access?.ok) return fail(404, 'Not found');
  const [ws, row] = await Promise.all([workspaceRules(t.workspaceId), approvalRow(t.kind, t.id)]);
  return { t, ws, role: access.role, row, state: stateOf(row), guest: Boolean(access.guest) };
}

/** An open review link of the target that allows comments (approval through links needs one). */
export async function openCommentLink(t: Pick<ApprovalTarget, 'kind' | 'id'>): Promise<boolean> {
  const where = t.kind === 'export' ? { kind: 'export', exportId: t.id } : { kind: 'take', recordingId: t.id };
  const now = new Date();
  return Boolean(await ShareLink.exists({ ...where, access: 'comment', revokedAt: { $exists: false }, $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: now } }] }));
}

async function nameOf(userId: string): Promise<string> {
  const u = await User.findById(userId).select('name').lean<{ name?: string }>();
  return u?.name || 'Someone';
}

const event = (action: IApprovalEvent['action'], by: string | null, name: string, note: string, round: number): IApprovalEvent => ({
  action, by: by ? oid(by) : null, name: name.slice(0, 80), ...(note ? { note } : {}), round, at: new Date(),
});

/** Writes only when the row is as it was read. */
async function saveIf(row: ApprovalRow, update: Record<string, unknown>): Promise<void> {
  // A take's media lock goes up before its approval is written, so no assembly write can land after the approval.
  if ((update.$set as { status?: string } | undefined)?.status === 'approved') await setTakeMediaLock(row, true);
  const done = await Approval.updateOne({ _id: row._id, updatedAt: row.updatedAt }, update);
  const now = await Approval.findById(row._id).select('status').lean<{ status?: string }>();
  await setTakeMediaLock(row, now?.status === 'approved');
  if (done.matchedCount !== 1) fail(409, 'Someone changed this at the same moment. Look again and try once more.');
}

/** Recording.mediaLockedAt follows the take's approval (takeParts.ts OPEN_TAKE makes assembly writes conditional on it). */
async function setTakeMediaLock(row: ApprovalRow, locked: boolean): Promise<void> {
  if (row.kind !== 'take') return;
  await Recording.updateOne({ _id: row.targetId }, locked ? { $set: { mediaLockedAt: new Date() } } : { $unset: { mediaLockedAt: 1 } });
}

const pushEvent = (e: IApprovalEvent) => ({ history: { $each: [e], $slice: -MAX_HISTORY } });

/** The row for a target, made (as Draft) when there is none yet. */
async function rowFor(t: ApprovalTarget): Promise<ApprovalRow> {
  const base = {
    kind: t.kind, targetId: t.id, workspaceId: t.workspaceId, projectId: t.projectId, ...(t.recordingId ? { recordingId: t.recordingId } : {}), ...(t.kind === 'post' ? { anyOne: true } : {}),
    ...(t.editId ? { editId: t.editId } : {}), ...(t.docHash ? { docHash: t.docHash } : {}), status: 'draft', round: 0, approvers: [], viaLink: false, links: [], history: [],
  };
  try {
    await Approval.updateOne({ kind: t.kind, targetId: t.id }, { $setOnInsert: base }, { upsert: true });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  const row = await approvalRow(t.kind, t.id);
  if (!row) return fail(500, 'Could not start the request');
  return row;
}

export interface RequestBody { approvers?: unknown; viaLink?: unknown; note?: unknown; dueAt?: unknown }

/** Who was named, checked one by one against the workspace (members who may approve, never the maker). */
function namedApprovers(ws: WorkspaceRules | null, raw: unknown, requesterId: string): string[] {
  const ids = Array.isArray(raw) ? [...new Set(raw.filter((v): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v)))] : [];
  for (const userId of ids) check(approverVerdict({ userId, role: roleOf(ws, userId) }, requesterId));
  return ids;
}

/** POST: ask the named members (and/or review link holders) to approve. Starts a new round. */
export async function requestApproval(userId: string, kind: unknown, id: unknown, body: RequestBody): Promise<void> {
  const l = await loadFor(userId, kind, id);
  if (!canRequest(l.role)) fail(403, 'Viewers cannot ask for approval. Ask an admin for Editor access.');
  // A guest on the show never names workspace members (they cannot see the member list).
  if (l.guest) fail(403, 'Guests on a show cannot ask for approval. Ask whoever shared it.');
  if (!l.t.ready) fail(409, 'Only a finished export can be sent for approval.');
  const approvers = namedApprovers(l.ws, body.approvers, userId);
  const viaLink = body.viaLink === true;
  check(requestVerdict(l.state, approvers.length, viaLink));
  const due = cleanDue(body.dueAt, Date.now());
  if (!due.ok) fail(400, due.message);
  if (viaLink && !(await openCommentLink(l.t))) fail(409, 'Make a review link that allows comments first (Share for review), then ask again.');
  const row = l.row ?? (await rowFor(l.t));
  const next = startRound(userId, approvers, viaLink);
  const note = cleanNote(body.note);
  const name = await nameOf(userId);
  const round = (row.round ?? 0) + 1;
  await saveIf(row, {
    $set: {
      status: next.status, round, requestedBy: oid(userId), requestedAt: new Date(), note, viaLink, links: [], ...(l.t.kind === 'post' ? { anyOne: true } : {}),
      approvers: approvers.map((a) => ({ userId: oid(a), decision: 'pending' })), ...(l.t.docHash ? { docHash: l.t.docHash } : {}),
      ...(due.at ? { dueAt: due.at } : {}),
    },
    $unset: { decidedAt: 1, ...(due.at ? {} : { dueAt: 1 }) },
    $push: pushEvent(event('requested', userId, name, note, round)),
  });
  void notifyRequested(l.t, round, { id: userId, name }, approvers, note);
  void recordActivity({ actorId: userId, action: 'approval.requested', target: { kind: l.t.kind, id: l.t.id, name: l.t.title }, where: { projectId: l.t.projectId }, detail: approvers.length ? `${approvers.length} approver${approvers.length === 1 ? '' : 's'}${viaLink ? ' and review links' : ''}` : 'review links' });
}

export interface DecideBody { decision?: unknown; note?: unknown }

interface Decider { actor: DecideActor; userId: string | null; name: string; src?: string }

/** Applies one decision for an actor already checked against the target. */
export async function applyFor(l: Pick<Loaded, 't' | 'row' | 'state'>, who: Decider, body: DecideBody): Promise<ApprovalStatus> {
  if (!isDecision(body.decision)) fail(400, 'Choose Approve or Request changes.');
  const decision = body.decision;
  const note = cleanNote(body.note);
  if (decision === 'changes_requested' && !note) fail(400, 'Say what needs to change.');
  check(decideVerdict(l.state, who.actor));
  const row = l.row as ApprovalRow;
  const next = applyDecision(l.state, who.actor, decision);
  const now = new Date();
  const set: Record<string, unknown> = { status: next.status, ...(next.status !== 'in_review' ? { decidedAt: now } : {}) };
  if (who.actor.kind === 'member') {
    const uid = who.actor.userId;
    const mine = { userId: oid(uid), decision, note, at: now };
    const rows = row.approvers ?? [];
    // A post's owner or admin may decide unnamed (anyOne): they join the list with their decision.
    set.approvers = rows.some((a) => String(a.userId) === uid) ? rows.map((a) => (String(a.userId) === uid ? mine : a)) : [...rows, mine];
  } else {
    const key = who.actor.key;
    set.links = [...(row.links ?? []).filter((x) => x.key !== key), { key, name: who.name.slice(0, 80), decision, note, at: now, ...(who.src ? { src: who.src } : {}) }];
  }
  await saveIf(row, { $set: set, $push: pushEvent(event(decision, who.userId, who.name, note, row.round ?? 0)) });
  void notifyDecided(l.t, row.round ?? 0, l.state.requestedBy, { id: who.userId, name: who.name }, decision, note, next.status === 'approved');
  if (l.t.kind === 'post' && next.status === 'approved') await (await import('./postGate')).releasePost(l.t.id);
  void recordActivity({ actorId: who.userId, ...(who.userId ? {} : { actorName: `${who.name} (review link)` }), action: decision === 'approved' ? 'approval.approved' : 'approval.changes_requested', target: { kind: l.t.kind, id: l.t.id, name: l.t.title }, where: { projectId: l.t.projectId }, ...(note ? { detail: note } : {}) });
  return next.status;
}

/** POST decision by a named approver. */
export async function decideApproval(userId: string, kind: unknown, id: unknown, body: DecideBody): Promise<ApprovalStatus> {
  const l = await loadFor(userId, kind, id);
  const role = roleOf(l.ws, userId) ?? l.role;
  return applyFor(l, { actor: { kind: 'member', userId, role }, userId, name: await nameOf(userId) }, body);
}

/** The maker (or an owner or admin) takes a request back: Draft again. */
export async function withdrawApproval(userId: string, kind: unknown, id: unknown): Promise<void> {
  const l = await loadFor(userId, kind, id);
  check(withdrawVerdict(l.state, userId, roleOf(l.ws, userId) ?? l.role));
  const row = l.row as ApprovalRow;
  await saveIf(row, { $set: { status: 'draft' }, $push: pushEvent(event('withdrawn', userId, await nameOf(userId), '', row.round ?? 0)) });
  void recordActivity({ actorId: userId, action: 'approval.withdrawn', target: { kind: l.t.kind, id: l.t.id, name: l.t.title }, where: { projectId: l.t.projectId } });
}

/** An owner or admin unlocks an approved version: Draft again, so it can be changed, deleted or sent again. */
export async function reopenApproval(userId: string, kind: unknown, id: unknown, rawNote: unknown): Promise<void> {
  const l = await loadFor(userId, kind, id);
  check(reopenVerdict(l.state, roleOf(l.ws, userId) ?? l.role));
  const row = l.row as ApprovalRow;
  const note = cleanNote(rawNote);
  await saveIf(row, { $set: { status: 'draft' }, $unset: { decidedAt: 1 }, $push: pushEvent(event('reopened', userId, await nameOf(userId), note, row.round ?? 0)) });
  void recordActivity({ actorId: userId, action: 'approval.reopened', target: { kind: l.t.kind, id: l.t.id, name: l.t.title }, where: { projectId: l.t.projectId }, ...(note ? { detail: note } : {}) });
}

// ---- What the page shows ----------------------------------------------------

export interface ApprovalView {
  kind: ApprovalKind; targetId: string; status: ApprovalStatus; label: string; round: number; locked: boolean;
  requestedBy: { id: string; name: string } | null; requestedAt: string | null; note: string; viaLink: boolean;
  /** The due date of this round (ISO) and whether it passed while still open. */
  dueAt: string | null; overdue: boolean;
  approvers: Array<{ userId: string; name: string; decision: string; note?: string; at?: string }>;
  links: Array<{ name: string; decision: string; note?: string; at: string }>;
  history: Array<{ action: string; name: string; note?: string; round: number; at: string }>;
}

async function userNames(ids: string[]): Promise<Map<string, string>> {
  const valid = [...new Set(ids)].filter((v) => mongoose.Types.ObjectId.isValid(v));
  const users = valid.length ? await User.find({ _id: { $in: valid.map(oid) } }).select('name').lean<Array<{ _id: Id; name?: string }>>() : [];
  return new Map(users.map((u) => [String(u._id), u.name || 'Someone']));
}

export async function viewApproval(t: Pick<ApprovalTarget, 'kind' | 'id'>, row: ApprovalRow | null): Promise<ApprovalView> {
  const state = stateOf(row);
  const names = await userNames([...(state.requestedBy ? [state.requestedBy] : []), ...state.approvers.map((a) => a.userId)]);
  const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : undefined);
  return {
    kind: t.kind, targetId: String(t.id), status: state.status, label: STATUS_LABEL[state.status], round: row?.round ?? 0, locked: isLocked(state.status),
    requestedBy: state.requestedBy ? { id: state.requestedBy, name: names.get(state.requestedBy) ?? 'Someone' } : null,
    requestedAt: iso(row?.requestedAt) ?? null, note: row?.note ?? '', viaLink: state.viaLink,
    dueAt: iso(row?.dueAt) ?? null, overdue: Boolean(row?.dueAt && state.status === 'in_review' && new Date(row.dueAt).getTime() < Date.now()),
    approvers: (row?.approvers ?? []).map((a) => ({ userId: String(a.userId), name: names.get(String(a.userId)) ?? 'Former member', decision: a.decision, ...(a.note ? { note: a.note } : {}), ...(a.at ? { at: iso(a.at) } : {}) })),
    links: (row?.links ?? []).map((x) => ({ name: x.name || 'Reviewer', decision: x.decision, ...(x.note ? { note: x.note } : {}), at: iso(x.at) ?? '' })),
    history: (row?.history ?? []).slice(-30).reverse().map((h) => ({ action: h.action, name: h.name || 'Someone', ...(h.note ? { note: h.note } : {}), round: h.round ?? 0, at: iso(h.at) ?? '' })),
  };
}

/** Members who may be asked (Owner, Admin, Editor), without the caller. */
export async function candidatesOf(ws: WorkspaceRules | null, callerId: string): Promise<Array<{ userId: string; name: string; role: WorkspaceRole }>> {
  if (!ws) return [];
  const people = ws.members
    .map((m) => ({ userId: String(m.userId), role: (String(m.userId) === String(ws.ownerId) ? 'owner' : m.role) as WorkspaceRole }))
    .filter((m) => m.userId !== callerId && APPROVER_ROLES.includes(m.role));
  const names = await userNames(people.map((p) => p.userId));
  return people.map((p) => ({ ...p, name: names.get(p.userId) ?? 'Someone' }));
}

/** What the caller may do now, so the page never guesses. */
export function abilitiesOf(l: Loaded, userId: string): { request: boolean; decide: boolean; withdraw: boolean; reopen: boolean; isApprover: boolean } {
  const role = roleOf(l.ws, userId) ?? l.role;
  const isApprover = l.state.approvers.some((a) => a.userId === userId);
  return {
    request: !l.guest && canRequest(l.role) && l.t.ready && l.state.status !== 'in_review' && l.state.status !== 'approved',
    decide: decideVerdict(l.state, { kind: 'member', userId, role }).ok,
    withdraw: withdrawVerdict(l.state, userId, role).ok,
    reopen: reopenVerdict(l.state, role).ok,
    isApprover,
  };
}
