'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { FOCUS, TAP } from '@/components/tape/ui';

/**
 * Delete a backstage chat message for everyone. Pattern from Slack and
 * Discord (the action sits on the message itself, shown on hover or keyboard
 * focus) and Linear's inline confirm: one press opens "Delete for everyone?"
 * in place, a second press deletes, Cancel or Escape backs out. No modal, no
 * window.confirm: the crew is running a live show and must not lose the room.
 * The resolved state is the message leaving every list at once (Discord).
 */

const ICON = `grid h-7 w-7 place-items-center rounded-full border-[1.5px] border-black bg-white text-black hover:bg-[#F6F7F8] ${TAP} ${FOCUS}`;

export function DeleteMessage({ onDelete, label }: { onDelete: () => void; label: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button
        type="button" className={`${ICON} opacity-0 transition-opacity group-hover/message:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100`}
        onClick={() => setAsking(true)} aria-label={label} title={label} data-testid="chat-delete"
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  }
  return (
    <div
      role="group" aria-label="Delete for everyone?"
      className="flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white py-0.5 pl-2.5 pr-0.5 text-[12px] text-black shadow-[0_2px_0_0_#000]"
      onKeyDown={(e) => { if (e.key === 'Escape') setAsking(false); }}
    >
      <span className="whitespace-nowrap font-medium">Delete for everyone?</span>
      <button
        type="button" autoFocus data-testid="chat-delete-confirm"
        onClick={() => { setAsking(false); onDelete(); }}
        className={`rounded-full bg-[#FF3B1F] px-2.5 py-1 font-semibold text-white hover:brightness-95 ${TAP} ${FOCUS}`}
      >
        Delete
      </button>
      <button type="button" onClick={() => setAsking(false)} className={`rounded-full px-2 py-1 font-medium hover:bg-[#F6F7F8] ${TAP} ${FOCUS}`}>
        Cancel
      </button>
    </div>
  );
}
