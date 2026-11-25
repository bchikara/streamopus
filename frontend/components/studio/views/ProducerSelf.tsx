'use client';

import { useEffect, useRef } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { useAudioLevel } from '@/hooks/useAudioLevel';
import { useSelfMirror } from '@/hooks/useSelfMirror';

/**
 * The producer's own seat. Producers are off stage (backend
 * services/stageState.ts), so they have no tile and used to never see
 * themselves or a word about where they are. Riverside's producer mode shows
 * the producer apart from the recorded people with a "not recorded" label,
 * and StreamYard's producer view keeps a small self preview out of the
 * broadcast; this is that: a small dark preview, the role, and the mic level.
 */
export function ProducerSelf({ name, stream, micStream, cameraOn, micOn }: {
  name: string; stream: MediaStream | null; micStream: MediaStream | null; cameraOn: boolean; micOn: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const level = useAudioLevel(micStream, micOn);
  const [mirror] = useSelfMirror();
  useEffect(() => {
    const el = video.current;
    if (el && el.srcObject !== stream) el.srcObject = stream;
  }, [stream, cameraOn]);

  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-full border-[1.5px] border-black bg-white py-1 pl-1 pr-3" title="Viewers never see you and you are not recorded. The host and other producers hear you; a guest hears you only in a private talk.">
      <span className="relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full bg-[#111] text-[13px] font-semibold text-white">
        {cameraOn && stream
          ? <video ref={video} autoPlay playsInline muted className={`h-full w-full object-cover ${mirror ? 'scale-x-[-1]' : ''}`} aria-hidden="true" />
          : (name.charAt(0).toUpperCase() || 'P')}
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-[13px] font-semibold">{name} · Producer</span>
        <span className="block truncate text-[12px] text-[#4A4E55]">Off stage · not recorded</span>
      </span>
      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${micOn ? 'text-black' : 'bg-[#FF3B1F] text-white'}`}
        style={micOn && level > 0.04 ? { boxShadow: `0 0 0 ${Math.round(1 + Math.min(1, level) * 4)}px #C7F000` } : undefined}
        role="img" aria-label={micOn ? 'Your mic is on' : 'Your mic is muted'}>
        {micOn ? <Mic size={13} /> : <MicOff size={13} />}
      </span>
    </div>
  );
}
