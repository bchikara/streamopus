'use client';

import { UserX } from 'lucide-react';
import { useConfirm } from '@/components/cue/ConfirmDialog';

/**
 * Remove someone from the session, after a confirm (Meet and Zoom confirm
 * removals too: it cannot be undone from the studio). Backend
 * socket/handlers/moderationHandlers.ts takes them out and bars their
 * account. A guest without an account could return under a new name with the
 * same link, so the confirm points to Invite > New link (InviteLinks.tsx).
 */
export function RemoveButton({ name, onRemove, className }: { name: string; onRemove: () => void; className: string }) {
  const { confirm, dialog } = useConfirm();
  return (
    <>
      {dialog}
      <button
        type="button"
        aria-label={`Remove ${name}`}
        title={`Remove ${name} from the session`}
        className={className}
        onClick={async () => {
          const ok = await confirm({
            title: `Remove ${name}?`,
            body: 'They leave the session now and cannot come back in. Anything they already recorded is kept. To stop anyone else using the link they had, make a new guest link in Invite.',
            confirmLabel: 'Remove',
          });
          if (ok) onRemove();
        }}
      >
        <UserX className="h-3.5 w-3.5" />
      </button>
    </>
  );
}
