'use client';

import { useRef } from 'react';
import { Hand, MicOff } from 'lucide-react';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';

/**
 * Raised hands in the order they went up, and "Mute everyone" for the people
 * running the show. Evidence (docs/redesign/STUDIO_RESEARCH.md): moderators
 * "don't remember who asked to speak first or second" (Jitsi #8104); a
 * StreamYard reviewer asked for one click to mute the whole panel.
 */
export function HandQueue({ participants, canRun, onMuteAll }: { participants: Map<string, StudioParticipant>; canRun: boolean; onMuteAll?: () => void }) {
  const raisedAt = useRef(new Map<string, number>());
  const now = Date.now();
  const raised = Array.from(participants.values()).filter((p) => p.hasRaisedHand);
  raised.forEach((p) => { if (!raisedAt.current.has(p.userId)) raisedAt.current.set(p.userId, now); });
  Array.from(raisedAt.current.keys()).forEach((id) => { if (!raised.some((p) => p.userId === id)) raisedAt.current.delete(id); });
  const queue = [...raised].sort((a, b) => (raisedAt.current.get(a.userId) ?? 0) - (raisedAt.current.get(b.userId) ?? 0));
  const unmuted = Array.from(participants.values()).filter((p) => p.isMicOn).length;

  // Mute everyone is about other people: hidden when you are alone.
  const canMuteAll = canRun && onMuteAll && participants.size > 0;
  if (!queue.length && !canMuteAll) return null;
  return (
    <div className="space-y-3">
      {queue.length > 0 && (
        <section aria-label="Raised hands" className="rounded-[16px] border-[1.5px] border-black bg-[#C7F000]/30 p-3">
          <p className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Hand size={15} /> Hands raised</p>
          <ol className="space-y-1">
            {queue.map((p, i) => (
              <li key={p.userId} className="flex items-center gap-2 text-[14px]">
                <span className="grid h-5 w-5 place-items-center rounded-full border-[1.5px] border-black bg-white text-[11px] font-bold">{i + 1}</span>
                <span className="truncate">{p.userName}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {canMuteAll && (
        <button type="button" onClick={onMuteAll} disabled={unmuted === 0}
          className="flex w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-black bg-white py-2 text-[14px] font-medium transition-colors hover:bg-[#F6F7F8] disabled:opacity-40">
          <MicOff size={15} /> {unmuted === 0 ? 'Everyone is muted' : `Mute everyone (${unmuted})`}
        </button>
      )}
    </div>
  );
}
