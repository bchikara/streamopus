'use client';

import { useEffect, useRef } from 'react';
import { MessageCircle } from 'lucide-react';
import VideoPlayer from '@/components/studio/VideoPlayer';
import { useToast } from '@/contexts/ToastContext';

/**
 * What a guest sees while backstage: an unmistakable state (users asked for
 * an obvious "offstage" marker), the show they are watching, and their own
 * small picture. When they are brought on, a clear "You're on stage".
 * Never unmutes them: their mic stays exactly as they left it.
 */

interface Props {
  place: 'stage' | 'backstage' | 'control' | null;
  hostName: string;
  talkingWith: string | null;
  localStream: MediaStream | null;
  isCameraOn: boolean;
  /** Their own recording's upload, after being sent back mid-show. */
  upload?: { pending: number; percent: number | null; failed: number; completed: number };
}

export function useOnStageAnnouncement(place: Props['place']): void {
  const { showToast } = useToast();
  const prev = useRef(place);
  useEffect(() => {
    if (prev.current === 'backstage' && place === 'stage') showToast('success', 'You’re on stage. Everyone in the show can see and hear you.');
    if (prev.current === 'stage' && place === 'backstage') showToast('info', 'You’re backstage again. Nobody on stage can see or hear you.');
    prev.current = place;
  }, [place, showToast]);
}

function uploadLine(upload: Props['upload']): string | null {
  if (!upload) return null;
  if (upload.failed > 0) return 'Part of your recording did not upload. Keep this tab open and tell the host.';
  if (upload.pending > 0) return `Your part is still saving${upload.percent !== null ? ` (${upload.percent}%)` : ''}. Keep this tab open.`;
  if (upload.completed > 0) return 'Your part is saved. You’re safe to leave whenever you like.';
  return null;
}

export function GuestBackstage({ place, hostName, talkingWith, localStream, isCameraOn, upload }: Props) {
  if (place === 'stage' && talkingWith) {
    return (
      <div role="status" className="pointer-events-none absolute left-1/2 top-4 z-20 -translate-x-1/2 rounded-full border-2 border-black bg-[#C7F000] px-4 py-2 text-sm font-semibold text-black shadow-[0_4px_0_0_#000]">
        <MessageCircle className="mr-1.5 inline h-4 w-4" /> {talkingWith} is talking to you privately
      </div>
    );
  }
  if (place !== 'backstage') return null;
  return (
    <>
      <div role="status" aria-live="polite" className="absolute inset-x-6 top-4 z-20 rounded-cue-lg border border-cue-hair bg-cue-surface/95 px-5 py-4 shadow-[0_4px_0_0_#000]">
        <p className="font-display text-lg font-medium text-black">You’re backstage</p>
        <p className="mt-1 text-sm text-[#4A4E55]">
          {talkingWith
            ? <>Talking privately with <span className="text-black">{talkingWith}</span>. Nobody else can hear you, and this isn’t recorded.</>
            : <>{hostName && hostName.toLowerCase() !== 'someone' ? hostName : 'The host'} will bring you on. Nobody on stage can see or hear you, and you’re not being recorded. Keep this tab open.</>}
        </p>
        {uploadLine(upload) && (
          <p className={`mt-2 text-sm font-medium ${upload && upload.failed > 0 ? 'text-[#C42A14]' : upload && upload.pending > 0 ? 'text-black' : 'text-black'}`}>{uploadLine(upload)}</p>
        )}
      </div>
      <div className="absolute bottom-24 right-6 z-20 h-[120px] w-[160px] overflow-hidden rounded-cue-lg border border-cue-hair-strong bg-cue-raised shadow-[0_4px_0_0_#000]">
        {localStream && isCameraOn
          ? <VideoPlayer stream={localStream} muted mirrored className="h-full w-full object-cover" />
          : <span className="grid h-full w-full place-items-center text-xs text-[#4A4E55]">Camera off</span>}
        <span className="absolute bottom-1.5 left-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">You</span>
      </div>
    </>
  );
}
