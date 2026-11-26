'use client';

import { STATUS_LABEL, type ApprovalStatus } from '@/lib/approvals/api';

/**
 * The approval state as a small badge on a row (Frame.io's status label,
 * Linear's issue state chip): neutral for Draft, lime for Approved, black for
 * In review, outlined for Changes requested. Calm: never red (a request for
 * changes is normal work, not a failure).
 */

const TONE: Record<ApprovalStatus, string> = {
  draft: 'bg-white text-[#4A4E55] ring-1 ring-[#E3E5E8]',
  in_review: 'bg-black text-white',
  changes_requested: 'bg-white text-black ring-[1.5px] ring-black',
  approved: 'bg-[#C7F000] text-black ring-[1.5px] ring-black',
};

export function ApprovalBadge({ status, hideDraft = false }: { status: ApprovalStatus | undefined; hideDraft?: boolean }) {
  const s = status ?? 'draft';
  if (hideDraft && s === 'draft') return null;
  return (
    <span data-testid="approval-badge" data-status={s} className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4 ${TONE[s]}`}>
      {STATUS_LABEL[s]}
    </span>
  );
}
