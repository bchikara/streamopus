'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { logger } from '@/lib/logger';
import { holdAudioContext } from '@/lib/audio/sharedAudioContext';
import { gainOf, playBed, type MusicBed } from '@/lib/webinar/musicBeds';
import type { WaitingMusicSetting } from '../api';

/**
 * The waiting room's music loop. Browsers refuse sound until the viewer taps,
 * so it starts with one clear "Play music" button (the same rule as the live
 * player's Unmute), at the host's volume, and the viewer can turn it down or
 * off. Cue's own beds are made in the browser; the host's upload loops from
 * the watch link. Leaving the waiting room (the show goes live) fades it out.
 */

export type { WaitingMusicSetting };

const FADE_SEC = 0.6;

interface Player { setVolume: (v: number) => void; stop: () => void }

/** Plays on the page's shared AudioContext (lib/audio/sharedAudioContext.ts), given back after the fade. */
function bedPlayer(bed: MusicBed, volume: number): Player {
  const hold = holdAudioContext();
  if (!hold) throw new Error('Web Audio is not available');
  const { ctx } = hold;
  const gain = ctx.createGain();
  gain.gain.value = gainOf(volume);
  gain.connect(ctx.destination);
  const stopBed = playBed(ctx, gain, bed);
  return {
    setVolume: (v) => gain.gain.setTargetAtTime(gainOf(v), ctx.currentTime, 0.05),
    stop: () => {
      gain.gain.setTargetAtTime(0, ctx.currentTime, FADE_SEC / 4);
      window.setTimeout(() => { stopBed(); gain.disconnect(); hold.release(); }, FADE_SEC * 1000);
    },
  };
}

function filePlayer(src: string, volume: number, onFail: () => void): Player {
  const el = new Audio(src);
  el.loop = true;
  el.volume = Math.min(1, volume / 100);
  el.onerror = onFail;
  void el.play().catch((e: Error) => { logger.info('[watch] waiting music did not start', { error: e.message }); onFail(); });
  return {
    setVolume: (v) => { el.volume = Math.min(1, v / 100); },
    stop: () => { el.pause(); el.removeAttribute('src'); el.load(); },
  };
}

export interface WaitingMusic { available: boolean; on: boolean; volume: number; failed: boolean; toggle: () => void; setVolume: (v: number) => void }

export function useWaitingMusic(setting: WaitingMusicSetting, fileSrc: string): WaitingMusic {
  const [on, setOn] = useState(false);
  const [volume, setVolumeState] = useState(setting.volume);
  const [failed, setFailed] = useState(false);
  const player = useRef<Player | null>(null);
  const available = setting.kind !== 'none';

  useEffect(() => {
    if (!on || !available) return;
    let p: Player;
    try {
      p = setting.kind === 'bed' ? bedPlayer(setting.bed, volume) : filePlayer(fileSrc, volume, () => { setFailed(true); setOn(false); });
    } catch (e) {
      logger.warn('[watch] waiting music unavailable', { error: (e as Error).message });
      setFailed(true); setOn(false);
      return;
    }
    player.current = p;
    return () => { p.stop(); player.current = null; };
    // Volume changes go through setVolume; restarting the loop on each change would skip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, available, setting.kind, setting.bed, fileSrc]);

  const setVolume = useCallback((v: number) => { setVolumeState(v); player.current?.setVolume(v); }, []);
  const toggle = useCallback(() => { setFailed(false); setOn((x) => !x); }, []);
  return { available, on, volume, failed, toggle, setVolume };
}
