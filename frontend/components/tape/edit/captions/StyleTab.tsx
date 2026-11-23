'use client';

import { useEffect, useRef, useState } from 'react';
import { sameLook as same, type EditCaptions } from '@/lib/edit/captionLook';
import { BTN_SECONDARY, INPUT } from '@/components/tape/ui';
import { LookControls, type LookEdit } from './LookControls';
import { PRESET_ITEMS, StyleGallery, type GalleryItem } from './StyleGallery';
import { deleteStyle, listStyles, saveStyle, type SavedStyle } from './takeWords';

/**
 * Pick a look, save it as your own, adjust any part of it. Presets first
 * (most people start from one and change one or two things, as in Submagic
 * and CapCut), saved looks next (Riverside keeps caption presets per
 * studio; here per person), then every setting.
 */

function SaveForm({ onSave }: { onSave: (name: string) => Promise<string | null> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  if (!open) return <button type="button" className={`${BTN_SECONDARY} w-full !py-1.5 !text-[13px]`} onClick={() => setOpen(true)}>Save as my style</button>;
  return (
    <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); void onSave(name).then((p) => { if (p) setProblem(p); else { setOpen(false); setName(''); setProblem(''); } }); }}>
      <div className="flex gap-1.5">
        <input ref={input} aria-label="Style name" placeholder="Name, e.g. Weekly show" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }} className={`${INPUT} !rounded-[10px] !px-2 !py-1.5 !text-[13px]`} />
        <button type="submit" disabled={!name.trim()} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}>Save</button>
      </div>
      {problem && <p role="status" className="text-[12px] text-[#4A4E55]">{problem}</p>}
    </form>
  );
}

export function StyleTab({ captions, e, apply }: { captions: EditCaptions; e: LookEdit; apply: (item: GalleryItem, style: string) => void }) {
  const [saved, setSaved] = useState<SavedStyle[]>([]);
  useEffect(() => { let alive = true; void listStyles().then((s) => { if (alive) setSaved(s); }); return () => { alive = false; }; }, []);
  const preset = PRESET_ITEMS.find((p) => same(p.look, e.look))?.id ?? null;
  const mine = saved.find((s) => same(s.look, e.look))?.id ?? null;
  const save = async (name: string) => {
    const r = await saveStyle(name.trim(), e.look);
    if (typeof r === 'string') return r;
    setSaved((list) => [...list.filter((s) => s.id !== r.id), r]);
    return null;
  };
  const remove = (id: string) => { void deleteStyle(id).then((ok) => { if (ok) setSaved((list) => list.filter((s) => s.id !== id)); }); };
  const items: GalleryItem[] = saved.map((s) => ({ id: s.id, name: s.name, look: s.look, onDelete: () => remove(s.id) }));
  return (
    <div className="space-y-4 p-3">
      <section aria-labelledby="cap-presets" className="space-y-2">
        <h3 id="cap-presets" className="text-[13px] font-semibold">Styles</h3>
        <StyleGallery label="Caption styles" items={PRESET_ITEMS} chosen={preset ?? (captions.look ? null : captions.style === 'default' ? 'clean' : captions.style)} brand={e.brand} onPick={(item) => apply(item, item.id)} />
      </section>
      <section aria-labelledby="cap-mine" className="space-y-2">
        <h3 id="cap-mine" className="text-[13px] font-semibold">Your styles</h3>
        {items.length > 0 && <StyleGallery label="Your caption styles" items={items} chosen={mine} brand={e.brand} onPick={(item) => apply(item, 'mine')} />}
        <SaveForm onSave={save} />
      </section>
      <section aria-labelledby="cap-adjust" className="space-y-2">
        <h3 id="cap-adjust" className="text-[13px] font-semibold">Adjust</h3>
        <LookControls e={e} />
      </section>
    </div>
  );
}
