'use client';

import { logger } from '@/lib/logger';
import { memo, useEffect, useRef } from 'react';
import { useAudioSetting, useParticipant, useParticipantIds } from '@/contexts/studioStores';
import { isPlayInterrupted } from '@/lib/media/isPlayInterrupted';
import { useStageState } from '@/lib/studio/stageStore';
import { returnLevel } from '@/lib/audio/mixMinus';

interface ParticipantAudioControlProps {
  sourceId: string;
  userId?: string;
  stream: MediaStream | null;
  isMicOn?: boolean;
  /** The program's level for this person when this guest hears the mix-minus (lib/audio/mixMinus.ts); 1 otherwise. */
  programLevel?: number;
}

/**
 * Autoplay unlock shared by every person's audio element: one document click
 * listener for the whole page (it used to be one per person), armed while any
 * element is mounted, and it starts every element still paused.
 */
const waiting = new Set<HTMLAudioElement>();
let unlockArmed = false;

function onFirstClick(): void {
  unlockArmed = false;
  waiting.forEach((el) => {
    if (!el.paused) return;
    el.play().catch((err) => {
      if (!isPlayInterrupted(err)) logger.error('[ParticipantAudioControl] Failed to play after click:', err);
    });
  });
}

function registerForUnlock(el: HTMLAudioElement): () => void {
  waiting.add(el);
  if (!unlockArmed) {
    unlockArmed = true;
    document.addEventListener('click', onFirstClick, { once: true });
  }
  return () => {
    waiting.delete(el);
    if (waiting.size === 0 && unlockArmed) {
      document.removeEventListener('click', onFirstClick);
      unlockArmed = false;
    }
  };
}

/** One source's audio element. Reads only its own volume setting (useAudioSetting), so another person's change skips it. */
function ParticipantAudioControl({ sourceId, userId, stream, isMicOn = true, programLevel = 1 }: ParticipantAudioControlProps) {
  const audioRef = useRef<HTMLAudioElement>(null);

  const identifier = sourceId || (userId ? `${userId}-camera` : '');
  const settings = useAudioSetting(identifier);

  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement || !stream) return;

    try {
      audioElement.srcObject = stream;
      audioElement.muted = false;

      const playPromise = audioElement.play();
      if (playPromise !== undefined) {
        playPromise.catch((err) => {
          if (!isPlayInterrupted(err)) logger.error(`[ParticipantAudioControl] Play failed for ${identifier}:`, err);
        });
      }
    } catch (error) {
      logger.error(`[ParticipantAudioControl] Error setting up audio for ${identifier}:`, error);
    }

    return () => {
      try {
        audioElement.pause();
        audioElement.srcObject = null;
      } catch (error) {
        logger.error(`[ParticipantAudioControl] Cleanup error for ${identifier}:`, error);
      }
    };
  }, [stream, identifier]);

  // Volume is applied when something it depends on changes, never on a timer: the settings, the
  // mic flag, and the track itself (mute/unmute, or a track added or removed on the stream).
  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement) return;

    const apply = () => {
      const audioTrack = stream?.getAudioTracks()[0];
      const trackDisabled = Boolean(audioTrack && !audioTrack.enabled);
      const shouldMute = settings.muted || trackDisabled || !isMicOn;
      const target = shouldMute ? 0 : Math.min(1, (settings.volume / 100) * programLevel);
      if (Math.abs(audioElement.volume - target) > 0.01) audioElement.volume = target;
    };
    apply();
    if (!stream) return;

    const tracks = stream.getAudioTracks();
    tracks.forEach((t) => { t.addEventListener('mute', apply); t.addEventListener('unmute', apply); });
    stream.addEventListener('addtrack', apply);
    stream.addEventListener('removetrack', apply);
    return () => {
      tracks.forEach((t) => { t.removeEventListener('mute', apply); t.removeEventListener('unmute', apply); });
      stream.removeEventListener('addtrack', apply);
      stream.removeEventListener('removetrack', apply);
    };
  }, [settings.volume, settings.muted, stream, isMicOn, programLevel]);

  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement) return;
    return registerForUnlock(audioElement);
  }, []);

  return (
    <audio
      ref={audioRef}
      autoPlay
      playsInline
      muted={false}
      style={{ display: 'none' }}
    />
  );
}

const MemoAudio = memo(ParticipantAudioControl);
export default MemoAudio;

/** One person's voice, and their shared screen's sound while they share. Re-renders only when this person changes. */
const PersonAudio = memo(function PersonAudio({ userId, meId }: { userId: string; meId?: string | null }) {
  const p = useParticipant(userId);
  const stage = useStageState();
  const level = returnLevel(stage, meId, userId);
  if (!p) return null;
  return (
    <>
      <MemoAudio sourceId={`${p.userId}-camera`} stream={p.stream} isMicOn={p.isMicOn} programLevel={level} />
      {p.isScreenSharing && p.screenStream && <MemoAudio sourceId={`${p.userId}-screen`} stream={p.screenStream} />}
    </>
  );
});

/**
 * Everyone's voice and shared-screen sound, which the tiles do not play
 * themselves. Reads the participant list only (a join or leave); each person's
 * element reads that person, so one guest's mute touches one audio element.
 */
export const ParticipantAudioControls = memo(function ParticipantAudioControls({ meId }: { /** A guest's own id: with the host's mix-minus on they hear the program's levels (lib/audio/mixMinus.ts). */ meId?: string | null }) {
  const ids = useParticipantIds();
  return <>{ids.map((id) => <PersonAudio key={id} userId={id} meId={meId} />)}</>;
});
