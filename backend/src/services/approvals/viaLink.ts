import { linkState } from '../../utils/reviewToken';
import type { Actor } from '../review/access';
import type { ShareLean } from '../review/shares';
import { applyFor, viewApproval, type DecideBody } from './flow';
import { approvalRow, approvalTarget, stateOf } from './target';
import type { ApprovalStatus } from '../../utils/approvalRules';

/**
 * Approving through a review link (the public /review/<token> page). Only
 * when the maker allowed link holders to approve, only through a link that
 * allows comments and still works. A reviewer without an account is known by
 * their browser key, as for their comments; a signed-in holder by their account.
 */

export interface LinkApprovalView {
  status: ApprovalStatus; label: string; note: string; requestedBy: string | null; canDecide: boolean;
  /** This visitor's own decision in the current round, if any. */
  mine: 'approved' | 'changes_requested' | null;
  decisions: Array<{ name: string; decision: string; note?: string }>;
}

const targetIdOf = (s: ShareLean): unknown => (s.kind === 'export' ? s.exportId : s.recordingId);
const keyOf = (actor: Actor): string => (actor.kind === 'reviewer' ? (actor.reviewerId ? `r:${actor.reviewerId}` : '') : `u:${actor.userId}`);

/** The approval as the review page shows it, or null when nobody asked for one. */
export async function linkApproval(share: ShareLean, actor: Actor): Promise<LinkApprovalView | null> {
  const t = await approvalTarget(share.kind, String(targetIdOf(share)));
  const row = t ? await approvalRow(t.kind, t.id) : null;
  if (!t || !row || row.round === 0) return null;
  const state = stateOf(row);
  const view = await viewApproval(t, row);
  const key = keyOf(actor);
  const mine = (row.links ?? []).find((l) => l.key === key)?.decision ?? null;
  return {
    status: view.status, label: view.label, note: view.note, requestedBy: view.requestedBy?.name ?? null, mine,
    canDecide: actor.kind !== 'owner' && state.status === 'in_review' && state.viaLink && share.access === 'comment' && linkState(share, Date.now()) === 'open' && Boolean(key),
    decisions: [
      ...view.approvers.filter((a) => a.decision !== 'pending').map((a) => ({ name: a.name, decision: a.decision, ...(a.note ? { note: a.note } : {}) })),
      ...view.links.map((l) => ({ name: l.name, decision: l.decision, ...(l.note ? { note: l.note } : {}) })),
    ],
  };
}

export class LinkApprovalError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** A link holder's decision. The owner of the work decides inside Cue, not through their own link. */
export async function decideViaLink(share: ShareLean, actor: Actor, name: string, body: DecideBody): Promise<ApprovalStatus> {
  if (actor.kind === 'owner') throw new LinkApprovalError(403, 'You made this. Approvers decide; open it in Cue to manage the request.');
  const t = await approvalTarget(share.kind, String(targetIdOf(share)));
  const row = t ? await approvalRow(t.kind, t.id) : null;
  if (!t || !row) throw new LinkApprovalError(409, 'Nobody asked for approval on this.');
  const linkOpen = linkState(share, Date.now()) === 'open';
  return applyFor({ t, row, state: stateOf(row) }, {
    actor: { kind: 'link', key: keyOf(actor), linkOpen, access: share.access },
    userId: actor.kind === 'member' ? actor.userId : null, name,
  }, body);
}
