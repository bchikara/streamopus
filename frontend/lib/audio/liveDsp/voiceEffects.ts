/**
 * Voice effects in the studio (tracker live-tts-voice-fx): a few fixed character presets, never a
 * copy of anyone's voice. Off by default; guests may use them only while the host allows it
 * (`Session.voiceFx.guests`, backend utils/liveAudio.ts), and a person with one on is labelled for
 * everyone in the studio (Voicemod/Discord pattern: the changed voice is named, never hidden).
 *
 * These are signal effects (pitch, ring modulation, band limits, drive). There is no voice model and
 * no way to give a preset a sample of someone's voice, so nothing here can clone a real person; voice
 * clones stay behind the consent rules (backend utils/voiceConsentRules.ts) and are not offered live.
 *
 * Pitch runs in the worklet (createPitchShifter below, self-contained: its source text is sent to the
 * audio thread); robot, radio and megaphone are native nodes (chain.ts), so they also run in low-CPU mode.
 */

export type VoiceEffect = 'none' | 'higher' | 'deeper' | 'robot' | 'radio' | 'megaphone';
export const VOICE_EFFECTS: VoiceEffect[] = ['none', 'higher', 'deeper', 'robot', 'radio', 'megaphone'];
export const isVoiceEffect = (v: unknown): v is VoiceEffect => typeof v === 'string' && (VOICE_EFFECTS as string[]).includes(v);

export const EFFECT_LABEL: Record<VoiceEffect, string> = { none: 'None', higher: 'Higher voice', deeper: 'Deeper voice', robot: 'Robot', radio: 'Radio', megaphone: 'Megaphone' };

/** Pitch ratios: about five semitones up or down (2^(5/12) = 1.335). */
export const PITCH_RATIO: Record<'higher' | 'deeper', number> = { higher: 1.335, deeper: 0.749 };
/** Ring modulator frequency for the robot (Hz): the classic low buzz. */
export const ROBOT_HZ = 50;

/** Band and drive of the two "speaker" presets: high-pass, low-pass, a mid push, soft-clip amount, output trim. */
export const SPEAKER: Record<'radio' | 'megaphone', { hp: number; lp: number; peakHz: number; peakDb: number; drive: number; trim: number }> = {
  radio: { hp: 450, lp: 3200, peakHz: 1800, peakDb: 3, drive: 2, trim: 0.8 },
  megaphone: { hp: 800, lp: 2600, peakHz: 1500, peakDb: 6, drive: 6, trim: 0.6 },
};

/** A tanh soft-clip curve for a WaveShaperNode, normalised so a full-scale input stays near full scale. */
export function driveCurve(drive: number, points = 1024): Float32Array<ArrayBuffer> {
  const out = new Float32Array(points);
  const norm = Math.tanh(drive);
  for (let i = 0; i < points; i++) {
    const x = (i / (points - 1)) * 2 - 1;
    out[i] = Math.tanh(drive * x) / norm;
  }
  return out;
}

/**
 * A granular pitch shifter: two read heads sweep a short delay line at (1 - ratio) per sample, half a
 * window apart, each faded in and out with sin^2 (the two fades always sum to one). Mono: processes
 * one channel in place. Self-contained (no outer names), so worklet.ts can send its source text.
 */
export function createPitchShifter(sampleRate: number, ratio: number) {
  const W = Math.max(64, Math.round(sampleRate * 0.04));
  const size = W * 2 + 8;
  const buf = new Float32Array(size);
  let w = 0;
  let ph = 0;
  const step = (1 - ratio) / W;
  const read = (d: number) => {
    let pos = w - d - 1;
    while (pos < 0) pos += size;
    const i = Math.floor(pos);
    const f = pos - i;
    const a = buf[i % size];
    const b = buf[(i + 1) % size];
    return a + (b - a) * f;
  };
  return (ch: Float32Array, n: number) => {
    for (let i = 0; i < n; i++) {
      buf[w] = ch[i];
      ph += step;
      ph -= Math.floor(ph);
      const p2 = (ph + 0.5) % 1;
      const s1 = Math.sin(Math.PI * ph);
      const s2 = Math.sin(Math.PI * p2);
      ch[i] = read(ph * W) * s1 * s1 + read(p2 * W) * s2 * s2;
      w = (w + 1) % size;
    }
  };
}
