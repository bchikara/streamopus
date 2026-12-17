'use client';

import type { Socket } from 'socket.io-client';
import { LIST_CARD, CHIP } from '@/components/tape/ui';
import { useParticipant } from '@/contexts/studioStores';
import { describeReport, type AudioReport } from '@/lib/audio/liveDsp/settings';
import { EFFECT_LABEL } from '@/lib/audio/liveDsp/voiceEffects';
import { SwitchRow } from './parts';
import type { LiveAudioView } from './useLiveSound';

/**
 * For the host and producers: each person's processing as their browser reports it (Riverside's and
 * StreamYard's participant panels show each guest's mic and settings), and the one switch that lets
 * guests use voice effects. Read only: a person's processing is theirs to set.
 */

function PersonRow({ id, report, me }: { id: string; report: AudioReport; me: { id: string; name: string } }) {
  const p = useParticipant(id);
  const name = id === me.id ? `${me.name} (you)` : p?.userName || 'Guest';
  return (
    <li className="flex items-center gap-2 px-3 py-2.5" data-testid={`sound-row-${id}`}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium">{name}</span>
        <span className="block text-[12px] text-[#4A4E55]" data-testid={`sound-state-${id}`}>{describeReport(report)}</span>
      </span>
      {report.fx !== 'none' && <span className={CHIP} data-testid={`sound-fx-${id}`}>{EFFECT_LABEL[report.fx]}</span>}
    </li>
  );
}

export function CrewSoundSection({ socket, sessionId, view, me }: { socket: Socket | null; sessionId: string; view: LiveAudioView; me: { id: string; name: string } }) {
  const reports = Object.entries(view.reports ?? {});
  return (
    <section aria-label="Everyone's sound" className="space-y-2">
      <h3 className="px-1 text-[13px] font-semibold">Everyone&apos;s sound</h3>
      <ul className={LIST_CARD}>
        <SwitchRow label="Guests may use voice effects" testId="voice-fx-allow" on={view.guestsFx}
          onChange={(on) => socket?.emit('voicefx:allow', { sessionId, on })}
          hint={view.guestsFx ? 'Guests can pick a voice effect; it is labelled for everyone.' : 'Off: guests use their own voice.'} />
        {reports.length === 0
          ? <li className="px-3 py-2.5 text-[13px] text-[#4A4E55]">Nobody has reported their sound yet.</li>
          : reports.map(([id, r]) => <PersonRow key={id} id={id} report={r} me={me} />)}
      </ul>
    </section>
  );
}
