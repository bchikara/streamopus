'use client';

import { useMemo, type ReactNode } from 'react';
import { MessageSquareText } from 'lucide-react';
import { DockButton } from '@/components/studio/StudioControlBar';
import type { Socket } from 'socket.io-client';
import type { Room } from 'livekit-client';
import type { StudioParticipant } from '@/contexts/studioTypes';
import { ProducerTalkback, targetLabel, type TalkbackPerson } from './ProducerTalkback';
import { useTalkback, type Talkback } from './useTalkback';

/**
 * Everything the producer's seat adds to the shared host/producer view
 * (views/HostView.tsx is near its size limit): push-to-talk, the people it
 * can reach, and the dock control. Inert for the host.
 */
export function useProducerSeat(o: {
  enabled: boolean; connected: boolean; socket: Socket | null; sessionId: string; getRoom: () => Room | null;
  me: string; talkPartner: string | null; participants: Map<string, StudioParticipant>; onStage: Map<string, StudioParticipant>; isRecording: boolean;
  /** Opens the cue card composer (studio/cue), next to push-to-talk. */
  onCue?: () => void;
}): { talkback: Talkback; dock: ReactNode; to: string } {
  const talkback = useTalkback({
    socket: o.socket, sessionId: o.sessionId, getRoom: o.getRoom, active: o.enabled && o.connected, me: o.me,
    talkPartner: o.enabled ? o.talkPartner : null,
  });
  const people = useMemo<TalkbackPerson[]>(() => Array.from(o.participants.values())
    .filter((p) => p.role === 'guest')
    .map((p) => ({ userId: p.userId, name: p.userName || 'Guest', where: o.onStage.has(p.userId) ? 'on stage' : 'backstage' })), [o.participants, o.onStage]);
  const dock = o.enabled ? (
    <div className="flex items-center gap-2">
      <ProducerTalkback talkback={talkback} people={people} isRecording={o.isRecording} />
      {o.onCue && <DockButton label="Cue card" title="Send a private cue card. Never on air." icon={<MessageSquareText size={19} />} onClick={o.onCue} />}
    </div>
  ) : undefined;
  return { talkback, dock, to: targetLabel(talkback.target, people) };
}
