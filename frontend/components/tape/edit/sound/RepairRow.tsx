'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cleanOn, editCleanAmount, personCleanAmount } from '@/lib/edit/cleanSound';
import { REPAIR_DEFAULT, type RepairTool } from '@/lib/edit/voiceRepair';
import type { VoiceFx } from '@/lib/edit/voiceFx';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { CleanAmountSlider } from './CleanAmountSlider';
import { withVoice } from './VoiceRow';

/**
 * A person's sound repair in the People panel: their own clean-up strength, de-ess, reduce room echo
 * and remove mouth clicks. Descript's Studio Sound and Adobe Podcast Enhance fold these into one
 * "enhance" amount; Audition, iZotope RX and Fairlight give each problem its own tool with one amount,
 * which is what people reach for when only one thing is wrong (a harsh S, a kitchen echo, lip smacks).
 * So: one switch and one amount per tool, all off until turned on, folded like the Mix row. De-ess and
 * echo are heard live (same maths as the export); mouth clicks are removed in the export only, and the
 * row says so. Dragging plays live and lands as one undo step, as the other sliders here.
 */

const PILL = `rounded-full border-[1.5px] border-black px-2.5 py-0.5 text-[12px] font-medium aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;
const SMALL = `rounded-full border-[1.5px] border-black bg-white px-2 py-0.5 text-[11px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;

const TOOLS: Array<{ id: RepairTool; label: string; hint: string; done: string; exportOnly?: boolean }> = [
  { id: 'deess', label: 'De-ess', hint: 'Softens harsh S and SH sounds: the voice dips for as long as an S is loud.', done: 'de-ess' },
  {
    id: 'dereverb', label: 'Reduce room echo',
    hint: 'Shortens the echo after each word by turning its tail down. It cannot take echo out from under the words; high settings can soften quiet word endings.',
    done: 'room echo reduction',
  },
  { id: 'declick', label: 'Remove mouth clicks', hint: 'Finds and repairs lip smacks and small clicks.', done: 'mouth click removal', exportOnly: true },
];

function summary(fx: VoiceFx, cleanText: string): string {
  const on = TOOLS.filter((t) => typeof fx[t.id] === 'number').map((t) => `${t.label} ${fx[t.id]}%`);
  return [cleanText, ...on].filter(Boolean).join(' · ') || 'Nothing on';
}

function ToolRow({ editor, personId, name, tool }: { editor: Editor; personId: string; name: string; tool: (typeof TOOLS)[number] }) {
  const { store } = editor;
  const fx = store.doc.people[personId]?.voice ?? {};
  const amount = fx[tool.id];
  const on = typeof amount === 'number';
  const settle = () => store.settle(`Changed ${name}’s ${tool.done}`);
  const current = () => store.current().people[personId]?.voice ?? {};
  return (
    <div className="space-y-1" data-testid={`edit-repair-${tool.id}`}>
      <div className="flex items-center gap-2">
        <span className="mr-auto text-[12px] text-[#4A4E55]">{tool.label}</span>
        <button type="button" data-testid={`edit-repair-${tool.id}-switch`} aria-pressed={on} aria-label={`${name}’s ${tool.label.toLowerCase()}`} className={PILL}
          onClick={() => store.commit(withVoice(store.doc, personId, { ...fx, [tool.id]: on ? undefined : REPAIR_DEFAULT }), `${on ? 'Turned off' : 'Turned on'} ${name}’s ${tool.done}`)}>
          {on ? 'On' : 'Off'}
        </button>
      </div>
      {on && (
        <>
          <label className="flex items-center gap-2.5 text-[12px] text-[#4A4E55]">
            <span className="w-16 shrink-0">Amount</span>
            <input type="range" data-testid={`edit-repair-${tool.id}-amount`} min={1} max={100} step={1} value={amount} aria-label={`${name}’s ${tool.label.toLowerCase()} amount`} aria-valuetext={`${amount}%`}
              onChange={(e) => store.preview(withVoice(store.current(), personId, { ...current(), [tool.id]: Number(e.target.value) }))}
              onPointerUp={settle} onKeyUp={settle} onBlur={settle}
              onDoubleClick={() => store.commit(withVoice(store.doc, personId, { ...fx, [tool.id]: REPAIR_DEFAULT }), `Reset ${name}’s ${tool.done}`)}
              className={`h-1 min-w-0 flex-1 accent-black ${FOCUS}`} />
            <span className="w-10 shrink-0 text-right tabular-nums">{amount}%</span>
          </label>
          <p className="text-[11px] leading-snug text-[#6B6F76]">
            {tool.hint}{tool.exportOnly && <span data-testid="edit-repair-export-only" className="font-semibold text-[#4A4E55]"> Heard in export: the preview plays it as recorded.</span>}
          </p>
        </>
      )}
    </div>
  );
}

function CleanStrength({ editor, personId, name }: { editor: Editor; personId: string; name: string }) {
  const { store } = editor;
  const doc = store.doc;
  const fx = doc.people[personId]?.voice ?? {};
  if (!cleanOn(doc)) return <p className="text-[11px] leading-snug text-[#6B6F76]">Clean up voices is off (Sound panel). Turn it on to set {name}’s own strength.</p>;
  const own = typeof fx.clean === 'number';
  const everyone = editCleanAmount(doc.audio);
  return (
    <div className="space-y-1" data-testid="edit-repair-clean">
      <CleanAmountSlider label="Clean-up" ariaLabel={`${name}’s clean-up strength`} amount={personCleanAmount(doc, personId)} testId="edit-repair-clean-amount"
        onCommit={(n) => store.commit(withVoice(store.doc, personId, { ...fx, clean: n }), `Set ${name}’s clean-up to ${n}%`)} />
      <div className="flex items-center gap-2 text-[11px] text-[#6B6F76]">
        <span className="mr-auto">{own ? `Own strength (everyone else: ${everyone}%)` : 'Same as everyone'}</span>
        {own && <button type="button" className={SMALL} onClick={() => store.commit(withVoice(store.doc, personId, { ...fx, clean: undefined }), `${name}’s clean-up: same as everyone`)}>Use everyone’s</button>}
      </div>
    </div>
  );
}

export function RepairRow({ editor, personId, name }: { editor: Editor; personId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const doc = editor.store.doc;
  const fx = doc.people[personId]?.voice ?? {};
  const cleanText = cleanOn(doc) ? `Clean-up ${personCleanAmount(doc, personId)}%` : '';
  const panelId = `repair-${personId}`;
  return (
    <div data-testid="edit-person-repair" className="rounded-[12px] bg-[#F6F7F8] px-2.5 py-2">
      <button type="button" aria-expanded={open} aria-controls={panelId} data-testid="edit-repair-toggle" onClick={() => setOpen(!open)}
        className={`flex w-full items-center gap-2 text-left text-[12px] ${FOCUS}`}>
        <span className="font-semibold text-black">Repair</span>
        <span className="min-w-0 flex-1 truncate text-[#6B6F76]" data-testid="edit-repair-summary">{summary(fx, cleanText)}</span>
        <ChevronDown size={14} aria-hidden className={open ? 'rotate-180' : ''} />
      </button>
      {open && (
        <div id={panelId} className="mt-2 space-y-2.5">
          <CleanStrength editor={editor} personId={personId} name={name} />
          {TOOLS.map((t) => <ToolRow key={t.id} editor={editor} personId={personId} name={name} tool={t} />)}
        </div>
      )}
    </div>
  );
}
