'use client';

import { Mic, MicOff } from 'lucide-react';
import { useAudioLevel } from '@/hooks/useAudioLevel';

/**
 * The producer's own seat. Producers are off stage (backend
 * services/stageState.ts), publish no camera and are never recorded
 * (owner decision 2026-11-24). Descript's Control Room lists producers as
 * "Not recorded" and lets them talk only through push-to-talk; Riverside's
 * producer mode shows the same "not recorded" label. So this is the role,
 * that label, and who hears you while you hold the talk button.
 */
export function ProducerSelf({ name, talking, to, micStream }: { name: string; talking: boolean; to: string; micStream: MediaStream | null }) {
  const level = useAudioLevel(micStream, talking);
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-full border-[1.5px] border-black bg-white py-1 pl-1 pr-3" title="Viewers never see or hear you and you are not recorded. Hold the talk button (or Space) to talk to the people you picked.">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#111] text-[13px] font-semibold text-white">{name.charAt(0).toUpperCase() || 'P'}</span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-[13px] font-semibold">{name} · Producer</span>
        <span className="block truncate text-[12px] text-[#4A4E55]">{talking ? `Talking to ${to}` : 'Off stage · not recorded'}</span>
      </span>
      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${talking ? 'bg-[#C7F000] text-black' : 'text-black/40'}`}
        style={talking && level > 0.04 ? { boxShadow: `0 0 0 ${Math.round(1 + Math.min(1, level) * 4)}px #C7F000` } : undefined}
        role="img" aria-label={talking ? `Talking to ${to}` : 'Listening (push-to-talk)'}>
        {talking ? <Mic size={13} /> : <MicOff size={13} />}
      </span>
    </div>
  );
}
