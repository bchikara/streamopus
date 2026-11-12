'use client';

import { useState } from 'react';
import type { Socket } from 'socket.io-client';
import { Copy, Check, UserPlus } from 'lucide-react';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { API_BASE_URL } from '@/lib/api-config';
import { placeOf } from '@/lib/studio/routing';
import { useStage } from '@/lib/studio/stageStore';
import type { CrewEntry, Invitee } from '@/hooks/useSessionInfo';
import { BackstageCard } from './BackstageCard';
import { deviceChecks } from './checks';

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
  participants: Map<string, StudioParticipant>;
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

export function BackstageStrip({ sessionId, socket, me, isHost, roomRecording, participants, crew, invitees, onInvite }: Props) {
  const { state, statuses } = useStage();
  const { copied, copy } = useCopyGuestLink(sessionId);
  if (!state) return null;

  const present = Array.from(participants.values());
  const waiting = present.filter((p) => p.role === 'guest' && placeOf(state, p.userId) === 'backstage');
  const presentIds = new Set(present.map((p) => p.userId));
  const missing = crew.filter((c) => c.role === 'guest' && !presentIds.has(c.userId) && c.userId !== me);
  const opened = new Set(crew.map((c) => c.email?.toLowerCase()).filter(Boolean));
  const notOpened = invitees.filter((i) => !opened.has(i.email.toLowerCase()));
  if (waiting.length === 0 && missing.length === 0 && notOpened.length === 0) return null;

  const nameOf = (id: string) => (id === me ? 'you' : participants.get(id)?.userName ?? 'someone');
  const emit = (event: string, payload: Record<string, unknown> = {}) => socket?.emit(event, { sessionId, ...payload });
  const blocked = isHost && roomRecording ? 'Your mic is recording. Ask your producer to talk, or stop recording first.' : undefined;
  const now = Date.now();

  return (
    <section aria-label="Backstage" className="border-t border-white/[0.06] px-6 pb-2 pt-3">
      <div className="mb-2 flex items-center gap-3">
        <h2 className="text-xs font-semibold text-cue-muted">Backstage <span className="text-cue-faint">{waiting.length}</span></h2>
        <p className="text-[11px] text-cue-faint">Not seen, heard or recorded until you bring them on.</p>
        {waiting.length >= 2 && (
          <button type="button" onClick={() => emit('stage:all-on')} className="ml-auto rounded-full bg-white px-3 py-1 text-xs font-semibold text-cue-bg hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50">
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
              camOn={p.isCameraOn}
              micLevel={statuses[p.userId]?.micLevel ?? 0}
              checks={deviceChecks(statuses[p.userId], p.connectionQuality, now)}
              talk={!talk ? 'none' : partner === me ? 'with-me' : 'with-other'}
              talkPartner={partner ? nameOf(partner) : undefined}
              talkBlockedReason={blocked}
              onTalk={() => emit('talk:start', { userId: p.userId })}
              onEndTalk={() => emit('talk:end')}
              onBringOn={() => emit('stage:set', { userId: p.userId, on: true })}
              onRemove={() => emit('participant:remove', { userId: p.userId })}
            />
          );
        })}
        {(missing.length > 0 || notOpened.length > 0) && (
          <li className="flex w-[260px] shrink-0 flex-col justify-between rounded-cue-lg border border-dashed border-white/[0.12] p-3">
            <div>
              <p className="text-xs font-semibold text-cue-muted">Not here yet</p>
              {missing.length > 0 && <p className="mt-1 text-sm text-cue-text">{missing.map((m) => m.name).join(', ')}</p>}
              {notOpened.length > 0 && (
                <p className="mt-1 text-[11px] text-cue-faint" title="Invited by email and hasn't opened the link yet">
                  Invited, link not opened: {notOpened.map((i) => i.email + (i.role === 'producer' ? ' (producer)' : '')).join(', ')}
                </p>
              )}
            </div>
            <div className="mt-2 flex gap-1.5">
              <button type="button" onClick={copy} className="flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1.5 text-xs font-semibold text-cue-text hover:bg-white/[0.14]">
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? 'Copied' : 'Copy their link'}
              </button>
              <button type="button" onClick={onInvite} className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-cue-muted hover:text-cue-text"><UserPlus className="h-3 w-3" /> Invite</button>
            </div>
          </li>
        )}
      </ul>
    </section>
  );
}
