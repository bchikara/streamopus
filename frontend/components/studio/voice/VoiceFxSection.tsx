'use client';

import { CARD_PICK, FOCUS } from '@/components/tape/ui';
import { setVoiceEffect } from '@/lib/audio/liveDsp/micProcessing';
import { EFFECT_LABEL, VOICE_EFFECTS, type VoiceEffect } from '@/lib/audio/liveDsp/voiceEffects';
import { useLiveSound } from './useLiveSound';

/**
 * Voice effects (tracker live-tts-voice-fx). Voicemod's preset grid, but few and fixed: a changed
 * voice is a bit of fun on a show, not a disguise, so everyone in the studio sees a "Voice effect"
 * label on the person (VoiceFxLabel.tsx) and the host decides whether guests may use one. Presets are
 * signal effects only; there is no way to sound like a particular real person here.
 */

const HINT: Record<VoiceEffect, string> = {
  none: 'Your own voice', higher: 'About five notes up', deeper: 'About five notes down',
  robot: 'A metallic buzz', radio: 'A small speaker', megaphone: 'Loud and distorted',
};

export function VoiceFxSection({ allowed }: { allowed: boolean }) {
  const s = useLiveSound();
  return (
    <section aria-label="Voice effect" className="space-y-2">
      <h3 className="px-1 text-[13px] font-semibold">Voice effect</h3>
      {!allowed
        ? <p className="px-1 text-[13px] text-[#4A4E55]" data-testid="voice-fx-not-allowed">The host has not allowed voice effects for guests.</p>
        : (
          <div role="radiogroup" aria-label="Voice effect" className="grid grid-cols-2 gap-2">
            {VOICE_EFFECTS.map((fx) => {
              const pitchOff = s.plan.mode === 'lite' && (fx === 'higher' || fx === 'deeper');
              return (
                <button key={fx} type="button" role="radio" aria-checked={s.fx === fx} disabled={pitchOff} onClick={() => setVoiceEffect(fx)}
                  className={`${CARD_PICK} px-3 py-2 text-left disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}>
                  <span className="block text-[14px] font-medium">{EFFECT_LABEL[fx]}</span>
                  <span className="block text-[12px] text-[#4A4E55]">{pitchOff ? 'Not in low-CPU mode' : HINT[fx]}</span>
                </button>
              );
            })}
          </div>
        )}
      {s.fx !== 'none' && <p className="px-1 text-[12px] text-[#4A4E55]">Everyone in the studio sees that you use a voice effect. It is in the stream and your recording.</p>}
    </section>
  );
}
