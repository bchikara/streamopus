'use client';

import { UserX } from 'lucide-react';
import { useConfirm } from '@/components/cue/ConfirmDialog';

/**
 * Remove someone from the session, after a confirm (Meet and Zoom confirm
 * removals too: it cannot be undone from the studio). Backend
 * socket/handlers/moderationHandlers.ts takes them out and keeps the join
 * link from letting them back in.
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
            body: 'They leave the session now and cannot come back with the join link. Anything they already recorded is kept.',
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
