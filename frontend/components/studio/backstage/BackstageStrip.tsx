'use client';

import { memo, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { Copy, Check, UserPlus } from 'lucide-react';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { useParticipants } from '@/contexts/studioStores';
import { API_BASE_URL } from '@/lib/api-config';
import { placeOf } from '@/lib/studio/routing';
import { useStage } from '@/lib/studio/stageStore';
import type { CrewEntry, Invitee } from '@/hooks/useSessionInfo';
import { BackstageCard } from './BackstageCard';
import { deviceChecks } from './checks';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS } from '@/components/tape/ui';

/**
 * The backstage strip under the stage, for the host and producers: who is
 * waiting (with their device facts), who opened the link but is not here,
 * and the actions to bring people on. Kept apart from the stage itself so
 * nobody is ever put on air by accident (docs/BACKSTAGE_RESEARCH.md).
 */

interface Props {
  sessionId: string;
  socket: Socket | null;
  me: string;
  isHost: boolean;
  roomRecording: boolean;
  crew: CrewEntry[];
  /** Email invites (host only). Shown until someone with that email opens the link. */
  invitees: Invitee[];
  onInvite: () => void;
}

function useCopyGuestLink(sessionId: string) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const token = localStorage.getItem('token');
    const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/invite-links`, {
      credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).catch(() => null);
    const d = r?.ok ? ((await r.json()) as { guest?: string }) : null;
    if (!d?.guest) return;
    await navigator.clipboard.writeText(`${window.location.origin}/join/${d.guest}`).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return { copied, copy };
}

/**
 * Memoized, and reads the participants store itself: HostView's re-renders
 * (a panel opening, a dialog) skip it; it re-renders for people and for the
 * guests' device reports it shows.
 */
export const BackstageStrip = memo(function BackstageStrip({ sessionId, socket, me, isHost, roomRecording, crew, invitees, onInvite }: Props) {
  const { state, statuses, uploads } = useStage();
  const participants = useParticipants();
  const { copied, copy } = useCopyGuestLink(sessionId);
  if (!state) return null;

  const present = Array.from(participants.values());
  const waiting = present.filter((p) => p.role === 'guest' && placeOf(state, p.userId) === 'backstage');
  const presentIds = new Set(present.map((p) => p.userId));
  // A guest who rejoined comes back as a new user with the same name: count
  // each name once, and not at all when someone by that name is here.
  const presentNames = new Set(present.map((p) => p.userName.trim().toLowerCase()));
  const missing = Array.from(new Set(crew
    .filter((c) => c.role === 'guest' && !presentIds.has(c.userId) && c.userId !== me)
    .map((c) => c.name.trim())
    .filter((n) => n && !presentNames.has(n.toLowerCase()))));
  const opened = new Set(crew.map((c) => c.email?.toLowerCase()).filter(Boolean));
  const notOpened = invitees.filter((i) => !opened.has(i.email.toLowerCase()));
  if (waiting.length === 0 && missing.length === 0 && notOpened.length === 0) return null;

  // A guest who rejoined from another device is a new account with the same name, and their old seat stays empty (backend utils/seatHandoff.ts).
  const norm = (n: string) => n.replace(/\s+/g, ' ').trim().toLowerCase();
  const emptySeatFor = (p: StudioParticipant) => crew.filter((c) => c.role === 'guest' && c.userId !== p.userId && state.stage.includes(c.userId) && !presentIds.has(c.userId) && norm(c.name) === norm(p.userName)).length === 1;
  const nameOf = (id: string) => (id === me ? 'you' : participants.get(id)?.userName ?? 'someone');
  const emit = (event: string, payload: Record<string, unknown> = {}) => socket?.emit(event, { sessionId, ...payload });
  const blocked = isHost && roomRecording ? 'Your mic is recording. Ask your producer to talk, or stop recording first.' : undefined;
  const now = Date.now();

  return (
    <section aria-label="Backstage" className="px-1 pb-1 pt-3">
      <div className="mb-2 flex items-center gap-3">
        <h2 className="text-[13px] font-semibold text-black md:font-tape-display md:text-[15px] md:font-medium">Backstage <span className="font-normal text-[#4A4E55]">{waiting.length}</span></h2>
        <p className="text-[12px] text-[#4A4E55] max-sm:hidden">Not seen, heard or recorded until you bring them on.</p>
        {waiting.length >= 2 && (
          <button type="button" onClick={() => emit('stage:all-on')} className={`${BTN_PRIMARY_SM} ml-auto !px-3 !py-1 !text-[13px] max-sm:min-h-11`}>
            Bring everyone on
          </button>
        )}
      </div>
      <ul className="flex gap-3 overflow-x-auto pb-1">
        {waiting.map((p) => {
          const talk = state.talks.find((t) => t.with === p.userId || t.by === p.userId);
          const partner = talk ? (talk.by === p.userId ? talk.with : talk.by) : undefined;
          return (
            <BackstageCard
              key={p.userId}
              name={p.userName}
              device={statuses[p.userId]?.device}
              stream={p.stream}
              photo={p.photo}
              camOn={p.isCameraOn}
              micLevel={statuses[p.userId]?.micLevel ?? 0}
              checks={deviceChecks(statuses[p.userId], p.connectionQuality, now, uploads[p.userId])}
              talk={!talk ? 'none' : partner === me ? 'with-me' : 'with-other'}
              talkPartner={partner ? nameOf(partner) : undefined}
              talkBlockedReason={blocked}
              onTalk={() => emit('talk:start', { userId: p.userId })}
              onEndTalk={() => emit('talk:end')}
              onBringOn={() => emit('stage:set', { userId: p.userId, on: true })}
              onTakeSeat={norm(p.userName) && emptySeatFor(p) ? () => emit('stage:take-seat', { userId: p.userId }) : undefined}
              onRemove={() => emit('participant:remove', { userId: p.userId })}
              waitingConsent={(state.needConsent ?? []).includes(p.userId)}
            />
          );
        })}
        {(missing.length > 0 || notOpened.length > 0) && (
          <li className="flex w-[260px] shrink-0 flex-col max-sm:w-[240px] justify-between rounded-[16px] border-[1.5px] border-dashed border-black/30 bg-white p-3 md:rounded-[20px] md:border-2 md:border-[#C9CDD2]">
            <div>
              <p className="text-[12px] font-semibold text-[#4A4E55]">Not here yet</p>
              {missing.length > 0 && <p className="mt-1 text-[14px] text-black">{missing.join(', ')}</p>}
              {notOpened.length > 0 && (
                <p className="mt-1 text-[12px] text-[#4A4E55]" title="Invited by email and hasn't opened the link yet">
                  Invited, link not opened: {notOpened.map((i) => i.email + (i.role === 'producer' ? ' (producer)' : '')).join(', ')}
                </p>
              )}
            </div>
            <div className="mt-2 flex gap-1.5">
              <button type="button" onClick={copy} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px] font-semibold`}>
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? 'Copied' : 'Copy their link'}
              </button>
              <button type="button" onClick={onInvite} className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold text-[#4A4E55] hover:text-black ${FOCUS}`}><UserPlus className="h-3 w-3" /> Invite</button>
            </div>
          </li>
        )}
      </ul>
    </section>
  );
});
