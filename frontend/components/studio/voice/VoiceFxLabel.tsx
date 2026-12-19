'use client';

import { AudioLines } from 'lucide-react';
import { useStageState } from '@/lib/studio/stageStore';
import { EFFECT_LABEL, isVoiceEffect } from '@/lib/audio/liveDsp/voiceEffects';
import { useLiveSound } from './useLiveSound';

/**
 * "Voice effect: Robot" on a person's tile (Voicemod / Discord soundboard etiquette: a changed voice is
 * named where the person is seen). Everyone in the studio sees it; the server sends the labels to guests
 * too (backend utils/liveAudio.ts). The local tile reads this browser's own effect.
 */
export function VoiceFxLabel({ userId, local }: { userId?: string; local: boolean }) {
  const state = useStageState();
  const own = useLiveSound().fx;
  const fx = local ? own : (state as { liveAudio?: { fx?: Record<string, unknown> } } | null)?.liveAudio?.fx?.[userId ?? ''];
  if (!isVoiceEffect(fx) || fx === 'none') return null;
  return (
    <span data-testid="voice-fx-label" title={`Voice effect: ${EFFECT_LABEL[fx]}`} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#C7F000] px-2 py-0.5 text-[11px] font-semibold text-black">
      <AudioLines className="h-3 w-3" aria-hidden="true" />
      <span>Voice effect: {EFFECT_LABEL[fx]}</span>
    </span>
  );
}
