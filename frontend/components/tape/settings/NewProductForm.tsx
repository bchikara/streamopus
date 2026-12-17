'use client';

import { useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT, SEGMENT, SEGMENTED, SELECTED } from '../ui';
import { createFileProduct, createVideoProduct, loadSources, type ProductFields, type SourceOption } from '@/lib/money/products';

/**
 * New product (Gumroad's "New product": pick what it is, name it, price it,
 * publish). Two kinds side by side as one segmented choice: a file to
 * download, or a replay or export to watch (Vimeo OTT pay-per-view). The
 * file is checked by Cue on upload; the size limit and the accepted types are
 * said before choosing, not after a failed upload.
 */

const CURRENCIES = ['usd', 'eur', 'gbp', 'cad', 'aud'];
const ACCEPT = '.pdf,.zip,.mp4,.mov,.webm,.mp3,.wav,.m4a,.flac,.ogg,.jpg,.jpeg,.png,.webp,.xmp,.lrtemplate,.cube,.txt,.csv,.srt,.vtt,.md';

function Fields({ f, set, file }: { f: ProductFields & { priceText: string }; set: (p: Partial<ProductFields & { priceText: string }>) => void; file: boolean }) {
  const ids = useId();
  return (
    <>
      <label htmlFor={`${ids}-t`} className="block text-[14px] font-medium">Title</label>
      <input id={`${ids}-t`} value={f.title} maxLength={100} required onChange={(e) => set({ title: e.target.value })} className={INPUT} placeholder={file ? 'Warm film presets' : 'Launch day, full replay'} />
      <label htmlFor={`${ids}-d`} className="block text-[14px] font-medium">Description <span className="font-normal text-[#4A4E55]">(optional)</span></label>
      <textarea id={`${ids}-d`} value={f.description} maxLength={2000} rows={3} onChange={(e) => set({ description: e.target.value })} className={INPUT} />
      <div className="flex flex-wrap items-end gap-2">
        <div><label htmlFor={`${ids}-p`} className="block text-[14px] font-medium">Price</label><input id={`${ids}-p`} inputMode="decimal" value={f.priceText} onChange={(e) => set({ priceText: e.target.value })} className={`${INPUT} w-[110px]`} /></div>
        <select aria-label="Currency" value={f.currency} onChange={(e) => set({ currency: e.target.value })} className={`${INPUT} w-auto`}>
          {CURRENCIES.map((c) => <option key={c} value={c}>{c.toUpperCase()}</option>)}
        </select>
        {file && <div><label htmlFor={`${ids}-c`} className="block text-[14px] font-medium">Downloads per buyer</label><input id={`${ids}-c`} type="number" min={1} max={50} value={f.downloadCap ?? 5} onChange={(e) => set({ downloadCap: Number(e.target.value) })} className={`${INPUT} w-[90px]`} /></div>}
      </div>
    </>
  );
}

function SourcePick({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data, loading } = useApiData<SourceOption[]>('money-product-sources', () => loadSources());
  if (loading && !data) return <p className="text-[14px] text-[#4A4E55]">Loading your replays and exports...</p>;
  if (!data?.length) return <p className="text-[14px] text-[#4A4E55]">Nothing to sell yet. Finish a show with a recording, or export an edit, and it shows here.</p>;
  return (
    <select aria-label="Replay or export" value={value} onChange={(e) => onChange(e.target.value)} className={INPUT} data-source-pick>
      <option value="">Choose a replay or export</option>
      {data.map((s) => <option key={`${s.type}:${s.id}`} value={`${s.type}:${s.id}`}>{s.type === 'replay' ? 'Replay' : 'Export'}: {s.name}</option>)}
    </select>
  );
}

export function NewProductForm({ maxMb, onDone }: { maxMb: number; onDone: () => void }) {
  const [kind, setKind] = useState<'file' | 'video'>('file');
  const [f, setF] = useState<ProductFields & { priceText: string }>({ title: '', description: '', price: 0, currency: 'usd', downloadCap: 5, priceText: '10.00' });
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const ids = useId();
  const set = (p: Partial<typeof f>) => setF((cur) => ({ ...cur, ...p }));
  const save = async () => {
    setNote('');
    const fields: ProductFields = { title: f.title.trim(), description: f.description.trim(), price: Math.round(Number(f.priceText) * 100), currency: f.currency };
    if (kind === 'file' && !file) { setNote('Choose a file.'); return; }
    if (kind === 'file' && file && file.size > maxMb * 1024 * 1024) { setNote(`Files can be up to ${maxMb} MB.`); return; }
    if (kind === 'video' && !source) { setNote('Choose a replay or export.'); return; }
    setBusy(true);
    const [type, id] = source.split(':');
    const r = await (kind === 'file' && file ? createFileProduct(file, { ...fields, downloadCap: f.downloadCap }) : createVideoProduct({ type, id }, fields))
      .catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    setBusy(false);
    if (r.ok) onDone(); else setNote(r.message);
  };
  return (
    <form className="space-y-3 px-5 py-4" onSubmit={(e) => { e.preventDefault(); void save(); }} data-product-form>
      <div role="radiogroup" aria-label="What are you selling?" className={`${SEGMENTED} w-fit`}>
        {(['file', 'video'] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={`${SEGMENT} ${kind === k ? SELECTED : ''}`}>{k === 'file' ? 'A file to download' : 'A replay or export to watch'}</button>)}
      </div>
      {kind === 'file' ? (
        <div>
          <label htmlFor={`${ids}-f`} className="block text-[14px] font-medium">File</label>
          <input id={`${ids}-f`} type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block text-[14px]" data-product-file />
          <p className="mt-1 text-[13px] text-[#4A4E55]">PDF, ZIP, video, audio, images, or preset files (XMP, LRTEMPLATE, CUBE). Up to {maxMb} MB. Stored privately; buyers get a link that works a few minutes.</p>
        </div>
      ) : <SourcePick value={source} onChange={setSource} />}
      <Fields f={f} set={set} file={kind === 'file'} />
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className={BTN_SECONDARY}>Cancel</button>
        <button type="submit" disabled={busy} className={BTN_PRIMARY_SM}>{busy && <Loader2 size={14} className="animate-spin" />} {busy && kind === 'file' ? 'Uploading' : 'Put on sale'}</button>
      </div>
    </form>
  );
}
