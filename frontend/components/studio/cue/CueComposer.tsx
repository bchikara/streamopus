'use client';

import { useEffect, useState } from 'react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT, SEGMENT } from '@/components/tape/ui';
import { clampCue, CUE_PRESETS, CUE_TEXT_MAX, type CueTo } from '@/lib/studio/cueCards';
import type { CueCards } from './useCueCards';

/**
 * Writing a cue card: who it goes to, a one-tap preset, or a short line of
 * your own. Presets send at once (a floor manager holds up a card, no second
 * step); typed text sends with Enter.
 */
export function CueComposer({ cue }: { cue: CueCards }) {
  const open = cue.composeTo !== null;
  const [to, setTo] = useState<CueTo>('');
  const [text, setText] = useState('');
  useEffect(() => {
    if (cue.composeTo === null) return;
    setTo(cue.composeTo || (cue.guests.length === 1 ? cue.guests[0] : cue.guests.length > 1 ? 'guests' : ''));
    setText('');
  }, [cue.composeTo, cue.guests]);

  const send = (body: string) => {
    if (!to || !body.trim()) return;
    cue.send(to, body);
    cue.close();
  };
  const chip = (id: CueTo, label: string) => (
    <button key={id} type="button" role="radio" aria-checked={to === id} onClick={() => setTo(id)} className={`${SEGMENT} border-[1.5px] border-black/15 !py-1 !text-[13px]`}>{label}</button>
  );
  return (
    <Modal open={open} onClose={cue.close} title="Cue card" description="Only they see it, near the top of their screen. Never on air or in the recording." maxWidth="max-w-md">
      <div className="space-y-4" data-testid="cue-composer">
        <div>
          <p className="mb-1.5 text-[13px] font-semibold">To</p>
          <div role="radiogroup" aria-label="Send the cue to" className="flex flex-wrap gap-1.5">
            {cue.guests.length > 1 && chip('guests', 'All guests')}
            {cue.people.map((p) => chip(p.userId, p.name))}
            {cue.people.length === 0 && <p className="text-[14px] text-[#4A4E55]">Nobody else is in the studio yet.</p>}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-[13px] font-semibold">Quick cues</p>
          <div className="flex flex-wrap gap-1.5">
            {CUE_PRESETS.map((p) => (
              <button key={p} type="button" disabled={!to} onClick={() => send(p)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>{p}</button>
            ))}
          </div>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="space-y-2">
          <label className="block">
            <span className="mb-1.5 flex justify-between text-[13px] font-semibold">Your own <span className="font-normal text-[#4A4E55]">{Array.from(text).length}/{CUE_TEXT_MAX}</span></span>
            <input value={text} onChange={(e) => setText(clampCue(e.target.value))} placeholder="Short and easy to read at a glance" className={INPUT} aria-label="Cue text" />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={cue.close} className={BTN_SECONDARY}>Cancel</button>
            <button type="submit" disabled={!to || !text.trim()} className={BTN_PRIMARY_SM}>Send cue</button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
