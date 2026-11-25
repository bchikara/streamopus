'use client';

import { Hand, Mic, MicOff, Plus, Users, Video, VideoOff, X } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { HandQueue } from '@/components/studio/HandQueue';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { GuestRulesCard } from '@/components/studio/GuestRules';
import type { GuestCan } from '@/lib/studio/routing';

interface SidebarUser {
  name?: string;
  email?: string;
}

interface ParticipantsSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  isHost: boolean;
  role: string;
  user: SidebarUser | null | undefined;
  participants: Map<string, StudioParticipant>;
  isMicOn: boolean;
  isCameraOn: boolean;
  joinRequests: Array<{ socketId: string; userId: string; userName: string; role: string }>;
  onApproveRequest: (socketId: string) => void;
  onRejectRequest: (socketId: string) => void;
  onInvite: () => void;
  /** Host and producers: mute every guest's mic (they can unmute themselves). */
  onMuteAll?: () => void;
  /** Host and producers: what guests may do. */
  guestRules?: { rules: GuestCan; onChange: (key: keyof GuestCan, on: boolean) => void; mayUnmute: string[]; onAskUnmute: (userId: string) => void };
}

const PILL = 'inline-flex items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black px-3 py-1.5 max-sm:min-h-11 text-[13px] font-medium text-black transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

function Person({ name, sub, badge, micOn, camOn, hand, you, ask }: { name: string; sub?: string; badge?: string; micOn: boolean; camOn: boolean; hand?: boolean; you?: boolean; ask?: { asked: boolean; onAsk: () => void } }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px] border-black text-[14px] font-semibold ${you ? 'bg-[#C7F000]' : 'bg-white'}`}>{name.charAt(0).toUpperCase() || 'G'}</span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 truncate text-[14px] font-medium text-black">
          <span className="truncate">{name}{you ? ' (you)' : ''}</span>
          {badge && <span className="rounded-full bg-black px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">{badge}</span>}
        </p>
        {sub && <p className="truncate text-[12px] text-[#4A4E55]">{sub}</p>}
      </div>
      {hand && <Hand size={16} aria-label="Hand raised" />}
      {ask && !micOn && <button type="button" onClick={ask.onAsk} disabled={ask.asked} aria-label={ask.asked ? `${name} can unmute now` : `Ask ${name} to unmute`} className={`${PILL} shrink-0 bg-white hover:bg-[#F6F7F8] disabled:opacity-50`}>{ask.asked ? 'Asked' : 'Ask to unmute'}</button>}
      <span className={`grid h-7 w-7 place-items-center rounded-full ${micOn ? 'text-black' : 'bg-[#FF3B1F] text-white'}`} aria-label={micOn ? 'Mic on' : 'Muted'}>{micOn ? <Mic size={15} /> : <MicOff size={15} />}</span>
      <span className="grid h-7 w-7 place-items-center text-black/60" aria-label={camOn ? 'Camera on' : 'Camera off'}>{camOn ? <Video size={15} /> : <VideoOff size={15} />}</span>
    </li>
  );
}

export function ParticipantsSidebar({
  isOpen,
  onClose,
  isHost,
  role,
  user,
  participants,
  isMicOn,
  isCameraOn,
  joinRequests,
  onApproveRequest,
  onRejectRequest,
  onInvite,
  onMuteAll,
  guestRules,
}: ParticipantsSidebarProps) {
  // Non-modal: you check who is here while running the show, so the room stays
  // usable. Invite lives in the top bar; it is repeated only in the empty state.
  const people = Array.from(participants.values());
  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      side="right"
      width="w-[380px]"
      docked
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b-[1.5px] border-black px-4 py-3.5">
          <h2 id="cue-sheet-title" className="flex items-center gap-2 font-tape-display text-[18px] font-medium text-black">
            People <span className="text-[14px] font-normal text-[#4A4E55]">{participants.size + 1}</span>
          </h2>
          <button type="button" onClick={onClose} aria-label="Close people" className="grid h-8 w-8 max-sm:h-11 max-sm:w-11 place-items-center rounded-full hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
            <X size={16} />
          </button>
        </div>
      }
    >
      <div className="space-y-4 p-4">
        {isHost && joinRequests.length > 0 && (
          <section aria-label="Asking to join" className="space-y-2">
            <p className="text-[13px] font-semibold">Asking to join · {joinRequests.length}</p>
            {joinRequests.map((r) => (
              <div key={r.socketId} className="flex items-center gap-2 rounded-[16px] border-[1.5px] border-black bg-white p-2.5">
                <span className="min-w-0 flex-1 truncate pl-1 text-[14px] font-medium">{r.userName}</span>
                <button type="button" onClick={() => onRejectRequest(r.socketId)} className={`${PILL} bg-white hover:bg-[#F6F7F8]`}><X size={13} /> Decline</button>
                <button type="button" onClick={() => onApproveRequest(r.socketId)} className={`${PILL} bg-[#C7F000] font-semibold`}><Plus size={13} /> Let in</button>
              </div>
            ))}
          </section>
        )}

        <HandQueue participants={participants} canRun={isHost || role === 'producer'} onMuteAll={onMuteAll} />

        <ul aria-label="In the room" className="divide-y divide-black/10 rounded-[16px] border-[1.5px] border-black bg-white">
          <Person you name={user?.name || 'Host'} sub={user?.email} badge={role === 'guest' ? undefined : role} micOn={isMicOn} camOn={isCameraOn} />
          {people.map((p) => (
            <Person key={p.userId} name={p.userName || 'Guest'} badge={p.role && p.role !== 'guest' ? p.role : undefined} micOn={p.isMicOn} camOn={p.isCameraOn} hand={p.hasRaisedHand}
              ask={guestRules && !guestRules.rules.unmute && (p.role ?? 'guest') === 'guest' ? { asked: guestRules.mayUnmute.includes(p.userId), onAsk: () => guestRules.onAskUnmute(p.userId) } : undefined} />
          ))}
        </ul>

        {guestRules && <GuestRulesCard rules={guestRules.rules} onChange={guestRules.onChange} />}

        {people.length === 0 && (
          <div className="px-4 py-6 text-center">
            <Users className="mx-auto h-7 w-7 text-black/30" />
            <p className="mt-2 text-[14px] text-[#4A4E55]">{isHost ? 'Nobody else is here yet.' : 'Waiting for others to join…'}</p>
            {isHost && <button type="button" onClick={onInvite} className={`${PILL} mt-3 bg-[#C7F000] font-semibold`}>Invite people</button>}
          </div>
        )}
      </div>
    </Sheet>
  );
}
