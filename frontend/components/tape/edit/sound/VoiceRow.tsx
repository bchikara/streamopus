'use client';

import { useEffect, useState } from 'react';
import { setPerson, type EditDoc } from '@/lib/edit/doc';
import { EQ_PRESETS, GATE_DEFAULT_DB, GATE_MAX_DB, GATE_MIN_DB, sanitizeVoice, VOICE_EQS, type VoiceEq, type VoiceFx } from '@/lib/edit/voiceFx';
import type { PlayerEngine } from '@/lib/edit/player/engine';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';

/**
 * A person's voice treatment in the People panel: an EQ preset by name and a noise gate with one
 * threshold. Premiere's Essential Sound and iMovie's equalizer offer named presets, not frequencies,
 * and so does this. Audition and Logic draw a gate's threshold against the live input level so the
 * user can see the room's level between words and set the threshold above it: the bar here is the
 * level the gate sees (after the EQ), live while playing, with the threshold as a black mark, and it
 * shows an honest dash when nothing plays (no made-up movement). Dragging plays live and lands as one
 * undo step. The same settings run in the export (lib/edit/voiceFx.ts).
 */

const SELECT = `mt-0.5 w-full rounded-[10px] border-[1.5px] border-black bg-white px-2 py-1.5 text-[13px] outline-none focus-visible:shadow-[0_0_0_3px_#C7F000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-black`;
const PILL = `rounded-full border-[1.5px] border-black px-2.5 py-0.5 text-[12px] font-medium aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;
const FLOOR = -80;

/** The level each person's gate sees, refreshed about 15 times a second while playing; empty when paused. */
export function useVoiceLevels(player: PlayerEngine, playing: boolean): Record<string, number> {
  const [levels, setLevels] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!playing) { setLevels({}); return; }
    const id = window.setInterval(() => setLevels(player.voiceLevels()), 66);
    return () => window.clearInterval(id);
  }, [player, playing]);
  return levels;
}

const pos = (db: number) => `${Math.max(0, Math.min(100, ((db - FLOOR) / -FLOOR) * 100))}%`;

/** The person's voice settings replaced by `fx` (every field: repair amounts and clean-up strength included), cleaned as stored. */
export function withVoice(doc: EditDoc, id: string, fx: VoiceFx): EditDoc {
  return setPerson(doc, id, { voice: sanitizeVoice(fx) });
}

export function VoiceRow({ editor, personId, name, level }: { editor: Editor; personId: string; name: string; /** dBFS RMS now, undefined while paused */ level: number | undefined }) {
  const { store } = editor;
  const fx = store.doc.people[personId]?.voice ?? {};
  const gateOn = typeof fx.gate === 'number';
  const threshold = fx.gate ?? GATE_DEFAULT_DB;
  const open = level !== undefined && level > threshold;
  const settle = () => store.settle(`Changed ${name}’s noise gate`);
  return (
    <div data-testid="edit-person-voice" className="space-y-2">
      <label className="block text-[12px] text-[#4A4E55]">Voice
        <select data-testid="edit-voice-eq" value={fx.eq ?? ''} aria-label={`${name}’s voice EQ`} className={SELECT}
          onChange={(e) => store.commit(withVoice(store.doc, personId, { ...fx, eq: (e.target.value || undefined) as VoiceEq | undefined }), `${name}’s voice: ${e.target.value ? EQ_PRESETS[e.target.value as VoiceEq].label : 'Natural'}`)}>
          <option value="">Natural (as recorded)</option>
          {VOICE_EQS.map((eq) => <option key={eq} value={eq}>{EQ_PRESETS[eq].label}</option>)}
        </select>
      </label>
      {fx.eq && <p className="text-[11px] leading-snug text-[#6B6F76]">{EQ_PRESETS[fx.eq].hint}</p>}
      <div className="flex items-center gap-2">
        <span className="mr-auto text-[12px] text-[#4A4E55]">Noise gate</span>
        <button type="button" data-testid="edit-voice-gate" aria-pressed={gateOn} className={PILL}
          title="Turns the room down between words; the words and their endings pass as they are"
          onClick={() => store.commit(withVoice(store.doc, personId, { ...fx, gate: gateOn ? undefined : GATE_DEFAULT_DB }), `${gateOn ? 'Turned off' : 'Turned on'} ${name}’s noise gate`)}>
          {gateOn ? 'On' : 'Off'}
        </button>
      </div>
      {gateOn && (
        <div className="space-y-1">
          <div aria-hidden data-testid="edit-voice-level" className="relative h-2 overflow-hidden rounded-full bg-[#EEF0F2]">
            {level !== undefined && <div className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-75 ${open ? 'bg-[#C7F000]' : 'bg-[#B9BDC3]'}`} style={{ width: pos(level) }} />}
            <div className="absolute inset-y-0 w-[2px] bg-black" style={{ left: pos(threshold) }} />
          </div>
          <label className="flex items-center gap-2.5 text-[12px] text-[#4A4E55]">
            <span className="w-16 shrink-0">Threshold</span>
            <input type="range" data-testid="edit-voice-threshold" min={GATE_MIN_DB} max={GATE_MAX_DB} step={1} value={threshold} aria-label={`${name}’s noise gate threshold`} aria-valuetext={`${threshold} dB`}
              onChange={(e) => store.preview(withVoice(store.current(), personId, { ...fx, gate: Number(e.target.value) }))}
              onPointerUp={settle} onKeyUp={settle} onBlur={settle} className={`h-1 min-w-0 flex-1 accent-black ${FOCUS}`} />
            <span className="w-12 shrink-0 text-right tabular-nums">{threshold} dB</span>
          </label>
          <p className="text-[11px] leading-snug text-[#6B6F76]">
            {level === undefined ? 'Play a part with pauses: the bar shows their level. Set the mark about 10 dB above the room.' : open ? 'Open: this is heard as it is.' : 'Closed: turned down 30 dB.'}
          </p>
        </div>
      )}
    </div>
  );
}
