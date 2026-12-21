import { notify } from '../notify';
import { logger } from '../../utils/logger';
import { slackAlert } from '../collabSlack';
import type { ApprovalTarget } from './target';

/**
 * Who hears about approvals, through services/notify.ts (inbox, open tabs,
 * and email by default: the outbox in development):
 * - asked to approve: each named approver (approval_request);
 * - a decision: whoever asked (approval_decision), with the note.
 * Never the person who acted. Resolves, never rejects.
 */

const excerpt = (v: string) => (v.length > 140 ? `${v.slice(0, 137)}...` : v);

export async function notifyRequested(t: ApprovalTarget, round: number, by: { id: string; name: string }, approverIds: string[], note: string): Promise<void> {
  try {
    for (const id of approverIds) {
      if (id === by.id) continue;
      await notify(id, 'approval_request', {
        title: `${by.name} asked you to approve ${t.title}`, body: note ? excerpt(note) : 'Open it to approve or request changes.',
        link: t.appLink, dedupeKey: `approval_request:${t.kind}:${t.id}:${round}:${id}`,
      });
    }
    void slackAlert(t.workspaceId, 'approval_request', `${by.name} asked for approval on ${t.title}`, t.appLink);
  } catch (error) {
    logger.warn('Approval request notifications skipped', { error: (error as Error).message });
  }
}

export async function notifyDecided(t: ApprovalTarget, round: number, requesterId: string | null, by: { id: string | null; name: string }, decision: 'approved' | 'changes_requested', note: string, final: boolean): Promise<void> {
  void slackAlert(t.workspaceId, 'approval_decision', decision === 'approved' ? `${by.name} approved ${t.title}` : `${by.name} asked for changes on ${t.title}`, t.appLink);
  if (!requesterId || requesterId === by.id) return;
  try {
    const title = decision === 'approved'
      ? `${by.name} approved ${t.title}${final ? '' : ' (more approvals to come)'}`
      : `${by.name} asked for changes on ${t.title}`;
    await notify(requesterId, 'approval_decision', {
      title, body: note ? excerpt(note) : undefined, link: t.appLink,
      dedupeKey: `approval_decision:${t.kind}:${t.id}:${round}:${by.id ?? by.name}:${decision}`,
    });
  } catch (error) {
    logger.warn('Approval decision notification skipped', { error: (error as Error).message });
  }
}
