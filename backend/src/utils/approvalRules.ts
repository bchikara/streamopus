import { can, type WorkspaceRole } from './workspaceRoles';

/**
 * Approvals, the rules only (no database): the states an export or a take
 * goes through, who may ask, who may decide, when it counts as approved,
 * what "approved" locks and when a download is held back. services/approvals/
 * applies them; __checks__/approval-rules.check.ts pins them.
 *
 * Patterns: Frame.io's review status (Needs review, In progress, Approved),
 * Filestage's and Ziflow's approval rounds (named reviewers, approve or
 * request changes with a note, a new version starts a new round), Notion and
 * Linear for keeping the state as a small badge on the row.
 *
 * - Draft: nobody has been asked (or the request was withdrawn).
 * - In review: waiting for the named approvers (and/or anyone holding a
 *   review link with comment access, when the maker allowed that).
 * - Changes requested: any one approver asked for changes. The maker fixes,
 *   exports again (a new export is a new version, back to Draft) or asks
 *   again on the same one.
 * - Approved: every named approver approved; with no named approvers, the
 *   first approval through a review link. An approved export is locked: it
 *   cannot be deleted until an owner or admin reopens it. New changes to the
 *   edit make a new export, which needs its own approval.
 */

export type ApprovalStatus = 'draft' | 'in_review' | 'changes_requested' | 'approved';
export type Decision = 'pending' | 'approved' | 'changes_requested';
export type Verdict = { ok: true } | { ok: false; status: 400 | 403 | 404 | 409; message: string };

export const APPROVAL_STATUSES: readonly ApprovalStatus[] = ['draft', 'in_review', 'changes_requested', 'approved'];
export const STATUS_LABEL: Record<ApprovalStatus, string> = { draft: 'Draft', in_review: 'In review', changes_requested: 'Changes requested', approved: 'Approved' };
/** Roles that may approve: people who could make the change themselves. Viewers comment instead. */
export const APPROVER_ROLES: readonly WorkspaceRole[] = ['owner', 'admin', 'editor'];
export const MAX_APPROVERS = 10;
export const MAX_NOTE = 1000;

export interface ApproverState { userId: string; decision: Decision }
export interface LinkDecisionState { key: string; decision: Exclude<Decision, 'pending'> }
export interface ApprovalState {
  status: ApprovalStatus;
  requestedBy: string | null;
  approvers: ApproverState[];
  /** Anyone holding a review link of it with comment access may decide too. */
  viaLink: boolean;
  links: LinkDecisionState[];
  /**
   * A social post under the workspace rule "Approval required before posting":
   * one approval is enough, and an owner or admin may decide without being
   * named (Canva's design approval: any one approver releases it).
   */
  anyOne?: boolean;
}

const ok: Verdict = { ok: true };
const no = (status: 400 | 403 | 404 | 409, message: string): Verdict => ({ ok: false, status, message });

export const DRAFT: ApprovalState = { status: 'draft', requestedBy: null, approvers: [], viaLink: false, links: [] };

/** May someone with this role ask for approval? Whoever can change the work. */
export const canRequest = (role: WorkspaceRole | null): boolean => can(role, 'edit');

/** May this member be named as an approver on a request made by `requesterId`? */
export function approverVerdict(candidate: { userId: string; role: WorkspaceRole | null }, requesterId: string): Verdict {
  if (!candidate.role) return no(400, 'They are not in this workspace.');
  if (!APPROVER_ROLES.includes(candidate.role)) return no(400, 'Viewers cannot approve. Make them an Editor first, or share a review link.');
  if (candidate.userId === requesterId) return no(400, 'You cannot approve your own work. Pick someone else.');
  return ok;
}

/** May a new round start from this state? Not while one is running, and not once approved (locked). */
export function requestVerdict(state: ApprovalState, approvers: number, viaLink: boolean): Verdict {
  if (state.status === 'in_review') return no(409, 'This is already waiting for approval.');
  if (state.status === 'approved') return no(409, 'This is approved and locked. Export again to make a new version, or ask an admin to reopen it.');
  if (approvers === 0 && !viaLink) return no(400, 'Pick at least one approver, or let review link holders approve.');
  if (approvers > MAX_APPROVERS) return no(400, `Pick up to ${MAX_APPROVERS} approvers.`);
  return ok;
}

/** A fresh round: everyone named is waiting, earlier decisions are cleared. */
export function startRound(requestedBy: string, approverIds: string[], viaLink: boolean): ApprovalState {
  const unique = [...new Set(approverIds)];
  return { status: 'in_review', requestedBy, approvers: unique.map((userId) => ({ userId, decision: 'pending' })), viaLink, links: [] };
}

export type DecideActor =
  | { kind: 'member'; userId: string; role: WorkspaceRole | null }
  | { kind: 'link'; key: string; linkOpen: boolean; access: 'comment' | 'view' };

/** May this person decide now? Named approvers who are still allowed to, or a review link holder when the maker allowed links. */
export function decideVerdict(state: ApprovalState, actor: DecideActor): Verdict {
  if (state.status !== 'in_review') return no(409, 'This is not waiting for a decision.');
  if (actor.kind === 'member') {
    const named = state.approvers.some((a) => a.userId === actor.userId);
    if (!named && state.anyOne && actor.userId !== state.requestedBy && can(actor.role, 'members')) return ok;
    if (!named) return no(403, 'Only the people asked can approve this.');
    if (!actor.role || !APPROVER_ROLES.includes(actor.role)) return no(403, 'Your role in this workspace no longer allows approving.');
    return ok;
  }
  if (!state.viaLink) return no(403, 'Approval was not asked through review links.');
  if (!actor.linkOpen || actor.access !== 'comment') return no(403, 'This link cannot approve. Ask for a link that allows comments.');
  if (!actor.key) return no(400, 'Add your name first.');
  return ok;
}

/** The status the decisions add up to. */
export function statusOf(approvers: ApproverState[], links: LinkDecisionState[], anyOne = false): ApprovalStatus {
  if (approvers.some((a) => a.decision === 'changes_requested') || links.some((l) => l.decision === 'changes_requested')) return 'changes_requested';
  if (anyOne) return approvers.some((a) => a.decision === 'approved') || links.some((l) => l.decision === 'approved') ? 'approved' : 'in_review';
  if (approvers.length > 0) return approvers.every((a) => a.decision === 'approved') ? 'approved' : 'in_review';
  return links.some((l) => l.decision === 'approved') ? 'approved' : 'in_review';
}

/** The state after a decision (the caller checked decideVerdict first). A link holder's later decision replaces their earlier one. */
export function applyDecision(state: ApprovalState, actor: DecideActor, decision: Exclude<Decision, 'pending'>): ApprovalState {
  const named = actor.kind === 'member' && state.approvers.some((a) => a.userId === actor.userId);
  let approvers = state.approvers;
  if (actor.kind === 'member') approvers = named ? state.approvers.map((a) => (a.userId === actor.userId ? { ...a, decision } : a)) : [...state.approvers, { userId: actor.userId, decision }];
  const links = actor.kind === 'link' ? [...state.links.filter((l) => l.key !== actor.key), { key: actor.key, decision }] : state.links;
  return { ...state, approvers, links, status: statusOf(approvers, links, Boolean(state.anyOne)) };
}

/** The maker, or an owner or admin, may withdraw a request that is still open. */
export function withdrawVerdict(state: ApprovalState, actorId: string, role: WorkspaceRole | null): Verdict {
  if (state.status !== 'in_review' && state.status !== 'changes_requested') return no(409, 'There is no open request to withdraw.');
  if (state.requestedBy === actorId && can(role, 'edit')) return ok;
  if (can(role, 'members')) return ok;
  return no(403, 'Only whoever asked, or an owner or admin, can withdraw it.');
}

/** Only an owner or admin unlocks an approved version (it goes back to Draft). */
export function reopenVerdict(state: ApprovalState, role: WorkspaceRole | null): Verdict {
  if (state.status !== 'approved') return no(409, 'Only an approved version can be reopened.');
  if (!can(role, 'members')) return no(403, 'Only an owner or admin can reopen an approved version.');
  return ok;
}

/** Approved work is locked: it cannot be deleted. */
export const isLocked = (status: ApprovalStatus | null | undefined): boolean => status === 'approved';

export const LOCKED_MESSAGE = 'This is approved and locked. An owner or admin can reopen it first.';

/**
 * The workspace setting "Require approval before downloading the final":
 * with it on, an export downloads once approved. Owners and admins always
 * may (they set the rule), and so may the named approvers of an open
 * request (they need to watch what they approve).
 */
export function downloadVerdict(input: { required: boolean; status: ApprovalStatus | null; role: WorkspaceRole | null; isApprover: boolean }): Verdict {
  if (!input.required || input.status === 'approved') return ok;
  if (can(input.role, 'members') || input.isApprover) return ok;
  return no(403, 'This workspace needs exports approved before they are downloaded. Request approval first.');
}

/** A note as stored: trimmed, at most MAX_NOTE characters, '' when absent. */
export function cleanNote(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, MAX_NOTE) : '';
}

export const isDecision = (v: unknown): v is Exclude<Decision, 'pending'> => v === 'approved' || v === 'changes_requested';

/** A due date may be set from an hour ahead up to a year ahead. */
export const DUE_MIN_MS = 3600_000;
export const DUE_MAX_MS = 366 * 86_400_000;
export const DUE_SOON_MS = 86_400_000;

/**
 * A request's due date (Ziflow and Filestage put one on each review step):
 * absent or empty = none; anything else must be a time between an hour and a
 * year from now, else a plain refusal.
 */
export function cleanDue(v: unknown, now: number): { ok: true; at: Date | null } | { ok: false; message: string } {
  if (v === undefined || v === null || v === '') return { ok: true, at: null };
  const at = typeof v === 'string' || typeof v === 'number' ? new Date(v) : null;
  if (!at || Number.isNaN(at.getTime())) return { ok: false, message: 'Pick a due date, or leave it empty.' };
  if (at.getTime() < now + DUE_MIN_MS) return { ok: false, message: 'Pick a due date at least an hour from now.' };
  if (at.getTime() > now + DUE_MAX_MS) return { ok: false, message: 'Pick a due date within a year.' };
  return { ok: true, at };
}

export type DueStage = 'none' | 'soon' | 'late';

/** Which reminder an open request is due for now (never for a decided or withdrawn one), each once per round. */
export function dueStage(input: { status: ApprovalStatus; dueAt?: Date | null; round: number; sent?: { soon?: number; late?: number } | null }, now: number): DueStage {
  if (input.status !== 'in_review' || !input.dueAt) return 'none';
  const left = input.dueAt.getTime() - now;
  if (left <= 0) return input.sent?.late === input.round ? 'none' : 'late';
  if (left <= DUE_SOON_MS) return input.sent?.soon === input.round || input.sent?.late === input.round ? 'none' : 'soon';
  return 'none';
}
