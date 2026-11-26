'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '@/lib/api';
import { applyPreset, type ClipExtras } from '@/lib/clips/clipExtras';
import { BTN_SECONDARY, FOCUS, INPUT } from '../ui';

/**
 * Saved clip presets: the extras of this clip kept under a name, and applied
 * to another clip in one press (Submagic's and Opus Clip's saved templates).
 * A preset keeps the hook's length, never its words; applying one keeps this
 * clip's hook words, or takes its first suggestion. REST: /api/clips/presets.
 */

export interface ClipPresetRow { id: string; name: string; extras: ClipExtras }
type Reply = { success?: boolean; message?: string; presets?: ClipPresetRow[]; preset?: ClipPresetRow };

interface Props { value: ClipExtras; suggestion: string; locked: boolean; onApply: (next: ClipExtras) => void }

export function ClipPresets({ value, suggestion, locked, onApply }: Props) {
  const [presets, setPresets] = useState<ClipPresetRow[]>([]);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    let live = true;
    void api.get('/api/clips/presets').then((r) => { const body = r as Reply; if (live && body.success) setPresets(body.presets ?? []); });
    return () => { live = false; };
  }, []);

  const save = async () => {
    const r = (await api.post('/api/clips/presets', { name, extras: value })) as Reply;
    if (r.success && r.preset) {
      const saved = r.preset;
      setPresets((p) => [saved, ...p.filter((x) => x.id !== saved.id)]);
      setNaming(false); setName(''); setNote(`Saved as ${saved.name}.`);
    } else setNote(r.message ?? 'Could not save the preset.');
  };
  const remove = async (row: ClipPresetRow) => {
    const r = (await api.delete(`/api/clips/presets/${row.id}`)) as Reply;
    if (r.success) { setPresets((p) => p.filter((x) => x.id !== row.id)); setNote(`Deleted ${row.name}.`); }
    else setNote(r.message ?? 'Could not delete the preset.');
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[#E3E5E8] pt-3" data-testid="clip-presets">
      <span className="text-[13px] text-[#4A4E55]">Presets</span>
      {presets.map((p) => (
        <span key={p.id} className="inline-flex items-center rounded-full border-[1.5px] border-black bg-white">
          <button type="button" disabled={locked} data-preset={p.name} onClick={() => { onApply(applyPreset(p.extras, value, suggestion)); setNote(`Applied ${p.name}.`); }} className={`rounded-full py-1 pl-3 pr-1 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}>{p.name}</button>
          <button type="button" aria-label={`Delete preset ${p.name}`} onClick={() => { void remove(p); }} className={`grid h-7 w-7 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={13} aria-hidden /></button>
        </span>
      ))}
      {naming ? (
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void save(); }}>
          <input aria-label="Preset name" autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Podcast clips" className={`${INPUT} !w-44 !py-1.5 !text-[14px]`} />
          <button type="submit" disabled={!name.trim()} className={`${BTN_SECONDARY} !py-1 !text-[13px]`}>Save</button>
          <button type="button" onClick={() => setNaming(false)} className={`rounded px-1 text-[13px] underline underline-offset-4 ${FOCUS}`}>Cancel</button>
        </form>
      ) : (
        <button type="button" disabled={locked} onClick={() => setNaming(true)} className={`rounded px-1 text-[13px] font-medium underline underline-offset-4 ${FOCUS}`}>Save these as a preset</button>
      )}
      <span className="w-full text-[12px] text-[#6B6F76]" role="status">{note || 'A preset keeps the hook length, end card, zoom and music for your next clip.'}</span>
    </div>
  );
}
