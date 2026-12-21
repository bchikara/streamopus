'use client';

import { useEffect, useState } from 'react';
import { FOCUS, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { conflictsFor, keyConflict, keyLabel, parsePadKey, PAD_MODIFIERS, type PadModifier } from '@/lib/audio/padKeys';
import { padCodes, setStopAll, type BoardPrefs, type PadPrefs } from '@/lib/audio/boardPrefs';
import { keyCapture } from './usePadHotkeys';

/**
 * The selected pad's settings and the board's keys, under the pads.
 * Reference: Streamlabs and OBS hotkey fields (click, then press the key),
 * vMix audio inputs (a music bed is a looped input with ducking on), Elgato
 * Stream Deck (the key shows on the pad). Rows sit in one white card, like
 * every settings list in the studio.
 */

const ROW = 'flex items-center justify-between gap-3 px-3 py-2.5';
const LABEL = 'text-[13px] font-medium text-black';
const MOD_NAMES: Record<PadModifier, string> = { none: 'None', alt: 'Alt', shift: 'Shift' };

function Switch({ on, label, onChange, testId }: { on: boolean; label: string; onChange: (on: boolean) => void; testId?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} data-testid={testId}
      className={`relative h-6 w-10 shrink-0 rounded-full border-[1.5px] border-black transition-colors ${on ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`}>
      <span className={`absolute top-[2px] h-4 w-4 rounded-full bg-black transition-[left] ${on ? 'left-[19px]' : 'left-[2px]'}`} />
    </button>
  );
}

/** Click, then press a key: 0-9 or A-Z. Esc keeps the old key, Backspace removes it. */
function KeyField({ code, modifier, label, onKey, check, testId }: {
  code: string | null; modifier: PadModifier; label: string; testId?: string;
  onKey: (code: string | null) => void; check: (code: string) => string | null;
}) {
  const [waiting, setWaiting] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!waiting) return;
    keyCapture.active = true;
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { setWaiting(false); return; }
      if (e.key === 'Backspace' || e.key === 'Delete') { onKey(null); setNote(''); setWaiting(false); return; }
      const next = parsePadKey(e.code);
      if (!next) { setNote('Use 0 to 9 or a letter.'); return; }
      const clash = check(next);
      if (clash) { setNote(clash); return; }
      onKey(next); setNote(''); setWaiting(false);
    };
    window.addEventListener('keydown', down, true);
    return () => { window.removeEventListener('keydown', down, true); keyCapture.active = false; };
  }, [waiting, onKey, check]);
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" onClick={() => { setNote(''); setWaiting((w) => !w); }} aria-label={`${label}: ${code ? keyLabel(code, modifier) : 'none'}`} data-testid={testId}
        className={`min-w-[64px] rounded-[8px] border-[1.5px] border-black px-2 py-1 text-[12px] font-semibold ${waiting ? 'bg-[#C7F000] text-black' : 'bg-[#F6F7F8] text-black'} ${FOCUS}`}>
        {waiting ? 'Press a key' : code ? keyLabel(code, modifier) : 'Add key'}
      </button>
      {note && <p role="status" className="max-w-[220px] text-right text-[12px] text-[#4A4E55]">{note}</p>}
    </div>
  );
}

/** The selected sound: music bed or effect, ducking, loop and its key. */
export function PadSettings({ name, pad, board, sceneKeys, onChange }: {
  name: string; pad: PadPrefs; board: BoardPrefs; sceneKeys: readonly string[]; onChange: (next: PadPrefs) => void;
}) {
  const check = (code: string) => keyConflict(code, board.modifier, { sceneKeys, pads: {}, stopAll: null });
  return (
    <section aria-label={`Settings for ${name}`} data-testid="pad-settings">
      <h4 className="mb-2 text-[13px] font-semibold text-black">{name}</h4>
      <div className="tape-list divide-y divide-[#E3E5E8] rounded-[16px] border border-[#E3E5E8] bg-white">
        <div className={ROW}>
          <span className={LABEL}>Type</span>
          <div role="radiogroup" aria-label="Sound type" className={SEGMENTED}>
            {(['effect', 'bed'] as const).map((kind) => (
              <button key={kind} type="button" role="radio" aria-checked={pad.kind === kind} className={`${SEGMENT} !px-3 !py-1 !text-[12px]`}
                onClick={() => onChange(kind === 'bed' ? { ...pad, kind, duck: true, loop: true } : { ...pad, kind, duck: false, loop: false })}>
                {kind === 'bed' ? 'Music bed' : 'Effect'}
              </button>
            ))}
          </div>
        </div>
        <div className={ROW}>
          <span className={LABEL}>Duck under voices<span className="block text-[12px] font-normal text-[#4A4E55]">12 dB lower while anyone talks</span></span>
          <Switch on={pad.duck} label="Duck under voices" onChange={(duck) => onChange({ ...pad, duck })} testId="pad-duck" />
        </div>
        <div className={ROW}>
          <span className={LABEL}>Loop</span>
          <Switch on={pad.loop} label="Loop" onChange={(loop) => onChange({ ...pad, loop })} testId="pad-loop" />
        </div>
        <div className={ROW}>
          <span className={LABEL}>Key{pad.kind === 'bed' && <span className="block text-[12px] font-normal text-[#4A4E55]">Fades in and out over 2 s</span>}</span>
          <KeyField code={pad.key} modifier={board.modifier} label={`Key for ${name}`} check={check} onKey={(key) => onChange({ ...pad, key })} testId="pad-key" />
        </div>
      </div>
    </section>
  );
}

/** The board's keys: the modifier every pad key needs, and the stop-all key. */
export function BoardKeys({ board, sceneKeys, onChange }: { board: BoardPrefs; sceneKeys: readonly string[]; onChange: (next: BoardPrefs) => void }) {
  const clashes = conflictsFor(board.modifier, Object.fromEntries(Object.keys(padCodes(board)).map((c) => [c, ''])), board.stopAll, sceneKeys);
  const check = (code: string) => keyConflict(code, board.modifier, { sceneKeys, pads: {}, stopAll: null });
  return (
    <section aria-label="Sound keys" data-testid="board-keys">
      <h4 className="mb-2 text-[13px] font-semibold text-black">Keys</h4>
      <div className="tape-list divide-y divide-[#E3E5E8] rounded-[16px] border border-[#E3E5E8] bg-white">
        <div className={ROW}>
          <span className={LABEL}>Hold with every key</span>
          <div role="radiogroup" aria-label="Key modifier" className={SEGMENTED}>
            {PAD_MODIFIERS.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={board.modifier === m} onClick={() => onChange({ ...board, modifier: m })} className={`${SEGMENT} !px-3 !py-1 !text-[12px]`}>
                {MOD_NAMES[m]}
              </button>
            ))}
          </div>
        </div>
        <div className={ROW}>
          <span className={LABEL}>Stop all sounds</span>
          <KeyField code={board.stopAll} modifier={board.modifier} label="Stop all key" check={check} onKey={(code) => onChange(setStopAll(board, code))} testId="stop-all-key" />
        </div>
      </div>
      {clashes.length > 0 && <p role="status" className="mt-2 text-[12px] text-[#4A4E55]">{clashes[0]}</p>}
      <p className="mt-2 text-[12px] text-[#4A4E55]">Keys work whenever you are not typing. Saved for your account in this browser.</p>
    </section>
  );
}

