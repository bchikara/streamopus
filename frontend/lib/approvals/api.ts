import { api } from '@/lib/api';
import { getData } from '@/lib/net/loadError';

/**
 * Approvals of an export or a take (backend controllers/approvalController.ts,
 * rules in backend utils/approvalRules.ts). The server says what the caller
 * may do (`can`), so the screen never guesses.
 */

export type ApprovalStatus = 'draft' | 'in_review' | 'changes_requested' | 'approved';
export type ApprovalKind = 'export' | 'take' | 'post';
export type Decision = 'approved' | 'changes_requested';

export const STATUS_LABEL: Record<ApprovalStatus, string> = { draft: 'Draft', in_review: 'In review', changes_requested: 'Changes requested', approved: 'Approved' };

export interface ApprovalView {
  kind: ApprovalKind; targetId: string; status: ApprovalStatus; label: string; round: number; locked: boolean;
  requestedBy: { id: string; name: string } | null; requestedAt: string | null; note: string; viaLink: boolean;
  /** Due date of this round (ISO), and whether it passed while still waiting. */
  dueAt?: string | null; overdue?: boolean;
  approvers: Array<{ userId: string; name: string; decision: 'pending' | Decision; note?: string; at?: string }>;
  links: Array<{ name: string; decision: Decision; note?: string; at: string }>;
  history: Array<{ action: 'requested' | Decision | 'withdrawn' | 'reopened'; name: string; note?: string; round: number; at: string }>;
}

export interface ApprovalPage {
  approval: ApprovalView;
  can: { request: boolean; decide: boolean; withdraw: boolean; reopen: boolean; isApprover: boolean };
  candidates: Array<{ userId: string; name: string; role: 'owner' | 'admin' | 'editor' }>;
  /** An open review link that allows comments exists (needed to let link holders approve). */
  linkReady: boolean;
  title: string;
}

export type Sent = { ok: true; page: ApprovalPage } | { ok: false; message: string };

const at = (kind: ApprovalKind, id: string) => `/api/approvals/${kind}/${encodeURIComponent(id)}`;

const pick = (b: Record<string, unknown>): ApprovalPage | undefined => (b.approval && b.can ? (b as unknown as ApprovalPage) : undefined);

export const loadApproval = (kind: ApprovalKind, id: string): Promise<ApprovalPage> => getData(at(kind, id), pick);

async function send(path: string, body: unknown): Promise<Sent> {
  const r = await api.post<unknown>(path, body);
  const b = r as unknown as Record<string, unknown>;
  if (r.success === false) return { ok: false, message: r.message || 'That did not work. Try again.' };
  const page = pick(b);
  return page ? { ok: true, page } : { ok: false, message: 'That did not work. Try again.' };
}

export const requestApproval = (kind: ApprovalKind, id: string, input: { approvers: string[]; viaLink: boolean; note: string; dueAt?: string | null }) => send(at(kind, id), input);
export const decide = (kind: ApprovalKind, id: string, decision: Decision, note: string) => send(`${at(kind, id)}/decision`, { decision, note });
export const withdraw = (kind: ApprovalKind, id: string) => send(`${at(kind, id)}/withdraw`, {});
export const reopen = (kind: ApprovalKind, id: string, note: string) => send(`${at(kind, id)}/reopen`, { note });

/** What a link holder sees on the public review page (backend services/approvals/viaLink.ts). */
export interface LinkApproval {
  status: ApprovalStatus; label: string; note: string; requestedBy: string | null; canDecide: boolean;
  mine: Decision | null; decisions: Array<{ name: string; decision: Decision; note?: string }>;
}
