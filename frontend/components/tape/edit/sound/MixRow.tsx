'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { ChevronDown } from 'lucide-react';
import { setPerson, type EditDoc } from '@/lib/edit/doc';
import {
  BAND_SHAPE, COMP, COMP_PRESETS, DUCK_DEPTHS, EQ_LIMIT_DB, eqPresetOf, MIX_BANDS, MIX_EQ_PRESET_IDS, MIX_EQ_PRESETS, sanitizeMix,
  type CompPreset, type MixBand, type MixEqPreset, type PersonMix,
} from '@/lib/edit/mix';
import type { PlayerEngine } from '@/lib/edit/player/engine';
import { FOCUS, SEGMENT } from '@/components/tape/ui';
import type { Editor } from '../editor';

/**
 * A person's Mix in the People panel: pan, a three-band EQ with named presets, a compressor amount,
 * and Solo. Modelled on Premiere's Essential Sound (named EQ presets, one compressor amount),
 * Descript's and Riverside's track controls (pan and solo on the person's row) and Audacity's Bass and
 * Treble: named choices first, the three knobs under them for whoever wants them. Folded by default
 * so the list stays short; the summary says what is set. Dragging plays live and lands as one undo
 * step; double-click a slider to reset it. The same numbers run in the export (lib/edit/mix.ts).
 * Solo is the preview only, as in every editor: it is not saved and does not change the export.
 */

const SELECT = `mt-0.5 w-full rounded-[10px] border-[1.5px] border-black bg-white px-2 py-1.5 text-[13px] outline-none focus-visible:shadow-[0_0_0_3px_#C7F000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-black`;
const SLIDER = `h-1 min-w-0 flex-1 accent-black ${FOCUS}`;
const COMP_SEGMENT = SEGMENT.replace('px-4 py-1.5 text-[14px]', 'flex-1 px-2 py-1 text-[12px]');

let soloed: string[] = [];
const soloListeners = new Set<() => void>();
/** Who is soloed in the preview (outside the document: nothing here is saved or undone). */
export const soloUi = {
  get: (): string[] => soloed,
  toggle(id: string): void { soloed = soloed.includes(id) ? soloed.filter((x) => x !== id) : [...soloed, id]; for (const l of soloListeners) l(); },
  subscribe(fn: () => void): () => void { soloListeners.add(fn); return () => { soloListeners.delete(fn); }; },
};

/** The soloed people, kept in step with the player. */
export function useSolo(player: PlayerEngine): string[] {
  const ids = useSyncExternalStore(soloUi.subscribe, soloUi.get, soloUi.get);
  useEffect(() => { player.setSolo(ids); }, [player, ids]);
  return ids;
}

const withMix = (doc: EditDoc, id: string, mix: PersonMix): EditDoc => setPerson(doc, id, { mix: sanitizeMix(mix) });
export const panText = (pan: number): string => (pan === 0 ? 'Centre' : `${pan < 0 ? 'L' : 'R'} ${Math.round(Math.abs(pan) * 100)}`);
const dbText = (db: number) => `${db > 0 ? '+' : ''}${db} dB`;

function summary(mix: PersonMix): string {
  const preset = eqPresetOf(mix.eq);
  const eq = mix.eq ? (preset ? MIX_EQ_PRESETS[preset].label : 'Custom EQ') : 'Flat';
  return `${panText(mix.pan ?? 0)} · ${eq} · ${mix.comp ? `${COMP[mix.comp].label} compression` : 'No compression'}`;
}

function PanSlider({ editor, personId, name, pan }: { editor: Editor; personId: string; name: string; pan: number }) {
  const { store } = editor;
  const settle = () => store.settle(`Panned ${name}`);
  const mix = () => store.current().people[personId]?.mix ?? {};
  return (
    <label className="flex items-center gap-2.5 text-[12px] text-[#4A4E55]">
      <span className="w-12 shrink-0">Pan</span>
      <input type="range" data-testid="edit-mix-pan" min={-100} max={100} step={5} value={Math.round(pan * 100)} aria-label={`${name}’s pan`} aria-valuetext={panText(pan)}
        onChange={(e) => store.preview(withMix(store.current(), personId, { ...mix(), pan: Number(e.target.value) / 100 }))}
        onPointerUp={settle} onKeyUp={settle} onBlur={settle}
        onDoubleClick={() => store.commit(withMix(store.doc, personId, { ...mix(), pan: 0 }), `Centred ${name}`)} className={SLIDER} />
      <span className="w-12 shrink-0 text-right tabular-nums">{panText(pan)}</span>
    </label>
  );
}

function BandSlider({ editor, personId, name, band, db }: { editor: Editor; personId: string; name: string; band: MixBand; db: number }) {
  const { store } = editor;
  const label = BAND_SHAPE[band].label;
  const settle = () => store.settle(`Changed ${name}’s ${label.toLowerCase()} EQ`);
  const mix = () => store.current().people[personId]?.mix ?? {};
  const set = (doc: EditDoc, v: number) => withMix(doc, personId, { ...mix(), eq: { ...mix().eq, [band]: v } });
  return (
    <label className="flex items-center gap-2.5 text-[12px] text-[#4A4E55]">
      <span className="w-12 shrink-0">{label}</span>
      <input type="range" data-testid={`edit-mix-eq-${band}`} min={-EQ_LIMIT_DB} max={EQ_LIMIT_DB} step={0.5} value={db} aria-label={`${name}’s ${label.toLowerCase()} EQ`} aria-valuetext={dbText(db)}
        onChange={(e) => store.preview(set(store.current(), Number(e.target.value)))}
        onPointerUp={settle} onKeyUp={settle} onBlur={settle}
        onDoubleClick={() => store.commit(set(store.doc, 0), `Reset ${name}’s ${label.toLowerCase()} EQ`)} className={SLIDER} />
      <span className="w-12 shrink-0 text-right tabular-nums">{dbText(db)}</span>
    </label>
  );
}

function EqPicker({ editor, personId, name, mix }: { editor: Editor; personId: string; name: string; mix: PersonMix }) {
  const { store } = editor;
  const preset = eqPresetOf(mix.eq);
  const value = mix.eq ? preset ?? 'custom' : '';
  return (
    <label className="block text-[12px] text-[#4A4E55]">EQ
      <select data-testid="edit-mix-eq" value={value} aria-label={`${name}’s mix EQ preset`} className={SELECT}
        onChange={(e) => {
          const id = e.target.value as MixEqPreset | '' | 'custom';
          if (id === 'custom') return;
          store.commit(withMix(store.doc, personId, { ...mix, eq: id ? MIX_EQ_PRESETS[id].eq : undefined }), `${name}’s EQ: ${id ? MIX_EQ_PRESETS[id].label : 'Flat'}`);
        }}>
        <option value="">Flat</option>
        {MIX_EQ_PRESET_IDS.map((id) => <option key={id} value={id}>{MIX_EQ_PRESETS[id].label}</option>)}
        {value === 'custom' && <option value="custom">Custom</option>}
      </select>
      {preset && <span className="mt-1 block text-[11px] leading-snug text-[#6B6F76]">{MIX_EQ_PRESETS[preset].hint}</span>}
    </label>
  );
}

function CompPicker({ editor, personId, name, mix }: { editor: Editor; personId: string; name: string; mix: PersonMix }) {
  const { store } = editor;
  const pick = (comp: CompPreset | undefined) => store.commit(withMix(store.doc, personId, { ...mix, comp }), `${name}’s compression: ${comp ? COMP[comp].label : 'Off'}`);
  return (
    <div className="space-y-1">
      <span id={`comp-${personId}`} className="block text-[12px] text-[#4A4E55]">Compression <span className="text-[#6B6F76]">evens out loud and quiet words</span></span>
      <div role="radiogroup" aria-labelledby={`comp-${personId}`} data-testid="edit-mix-comp" className="flex gap-1 rounded-full border-[1.5px] border-black bg-white p-1">
        {([undefined, ...COMP_PRESETS] as Array<CompPreset | undefined>).map((c) => (
          <button key={c ?? 'off'} type="button" role="radio" aria-checked={mix.comp === c} aria-label={`${name}’s compression ${c ? COMP[c].label : 'off'}`}
            onClick={() => pick(c)} className={COMP_SEGMENT}>{c ? COMP[c].label : 'Off'}</button>
        ))}
      </div>
    </div>
  );
}

export function MixRow({ editor, personId, name }: { editor: Editor; personId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const mix = editor.store.doc.people[personId]?.mix ?? {};
  const panelId = `mix-${personId}`;
  return (
    <div data-testid="edit-person-mix" className="rounded-[12px] bg-[#F6F7F8] px-2.5 py-2">
      <button type="button" aria-expanded={open} aria-controls={panelId} data-testid="edit-mix-toggle" onClick={() => setOpen(!open)}
        className={`flex w-full items-center gap-2 text-left text-[12px] ${FOCUS}`}>
        <span className="font-semibold text-black">Mix</span>
        <span className="min-w-0 flex-1 truncate text-[#6B6F76]" data-testid="edit-mix-summary">{summary(mix)}</span>
        <ChevronDown size={14} aria-hidden className={open ? 'rotate-180' : ''} />
      </button>
      {open && (
        <div id={panelId} className="mt-2 space-y-2.5">
          <PanSlider editor={editor} personId={personId} name={name} pan={mix.pan ?? 0} />
          <EqPicker editor={editor} personId={personId} name={name} mix={mix} />
          {MIX_BANDS.map((b) => <BandSlider key={b} editor={editor} personId={personId} name={name} band={b} db={mix.eq?.[b] ?? 0} />)}
          <CompPicker editor={editor} personId={personId} name={name} mix={mix} />
        </div>
      )}
    </div>
  );
}

/** How far ducked sounds go down under speech, for the whole edit (doc.audio.duckDb). */
export function DuckDepth({ editor }: { editor: Editor }) {
  const { store } = editor;
  const db = store.doc.audio.duckDb;
  return (
    <label className="block text-[12px] text-[#4A4E55]">Lowered by
      <select data-testid="edit-duck-depth" value={db === undefined ? '' : String(db)} aria-label="How far sounds are lowered under speech" className={SELECT}
        onChange={(e) => {
          const v = e.target.value ? Number(e.target.value) : undefined;
          const { duckDb: _old, ...rest } = store.doc.audio;
          store.commit({ ...store.doc, audio: v === undefined ? rest : { ...rest, duckDb: v } }, v === undefined ? 'Ducking: automatic' : `Ducking: ${v} dB under speech`);
        }}>
        <option value="">Automatic (follows how loud the speech is)</option>
        {DUCK_DEPTHS.map((d) => <option key={d} value={d}>{d} dB</option>)}
      </select>
      <span className="mt-1 block text-[11px] leading-snug text-[#6B6F76]">Applies to every sound set to lower under speech.</span>
    </label>
  );
}
