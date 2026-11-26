'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ImageUp } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LIST_CARD } from '../ui';
import { podcastApi, type Podcast, type PodcastMeta } from '@/lib/podcast/api';

/**
 * The show's details, the fields Apple and Spotify read from the feed. A
 * settings card (Buzzsprout and Transistor keep these on one page, saved
 * together) with the cover upload checked on the server (square JPG or PNG,
 * 1400 to 3000 px). The owner email is only written into the feed's
 * itunes:owner, which is where Apple and Spotify send their codes.
 */

const LABEL = 'mb-1.5 block text-[14px] font-medium';
const HINT = 'mt-1 text-[13px] text-[#4A4E55]';
type Form = Pick<Podcast, 'title' | 'author' | 'description' | 'category' | 'language' | 'explicit' | 'type' | 'locked'> & { subcategory: string; ownerName: string; ownerEmail: string; website: string };

const formOf = (p: Podcast): Form => ({
  title: p.title, author: p.author, description: p.description, category: p.category, subcategory: p.subcategory ?? '', language: p.language,
  explicit: p.explicit, type: p.type, locked: p.locked, ownerName: p.ownerName ?? '', ownerEmail: p.ownerEmail ?? '', website: p.website ?? '',
});

function CoverUpload({ podcast, onSaved }: { podcast: Podcast; onSaved: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    const r = await podcastApi.cover(podcast.id, file);
    setBusy(false);
    if (input.current) input.current.value = '';
    if (!r.ok) { setNote(r.message); return; }
    setNote(r.body.recommended ? 'Cover saved.' : `Cover saved at ${r.body.size} x ${r.body.size}. Apple recommends 3000 x 3000.`);
    onSaved();
  };
  return (
    <div className="p-4">
      <p className={LABEL}>Cover art</p>
      <input ref={input} type="file" accept="image/jpeg,image/png" className="sr-only" aria-label="Cover art file" data-testid="podcast-cover-input" onChange={(e) => void pick(e.target.files?.[0])} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className={BTN_SECONDARY}><ImageUp size={15} aria-hidden /> {busy ? 'Uploading' : podcast.coverUrl ? 'Replace cover' : 'Add cover'}</button>
      <p className={HINT} role="status">{note || 'Square JPG or PNG, 1400 to 3000 pixels; 3000 x 3000 is best.'}</p>
    </div>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return <div className="p-4"><label htmlFor={id} className={LABEL}>{label}</label>{children}{hint && <p className={HINT}>{hint}</p>}</div>;
}

function CategoryFields({ form, set, meta }: { form: Form; set: (p: Partial<Form>) => void; meta: PodcastMeta | null }) {
  const subs = meta?.categories[form.category] ?? [];
  return (
    <div className="grid gap-0 sm:grid-cols-2">
      <Field id="podcast-category" label="Category">
        <select id="podcast-category" value={form.category} onChange={(e) => set({ category: e.target.value, subcategory: '' })} className={INPUT}>
          <option value="">Choose a category</option>
          {Object.keys(meta?.categories ?? {}).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      <Field id="podcast-subcategory" label="Subcategory">
        <select id="podcast-subcategory" value={form.subcategory} disabled={subs.length === 0} onChange={(e) => set({ subcategory: e.target.value })} className={INPUT}>
          <option value="">None</option>
          {subs.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
    </div>
  );
}

function ShowFields({ form, set, meta }: { form: Form; set: (p: Partial<Form>) => void; meta: PodcastMeta | null }) {
  const text = (k: 'title' | 'author' | 'ownerName' | 'ownerEmail' | 'website') => ({ value: form[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => set({ [k]: e.target.value }), className: INPUT });
  return (
    <>
      <Field id="podcast-title" label="Title"><input id="podcast-title" maxLength={255} {...text('title')} /></Field>
      <Field id="podcast-author" label="Author" hint="The name listeners see under the title."><input id="podcast-author" maxLength={255} {...text('author')} /></Field>
      <Field id="podcast-description" label="Description"><textarea id="podcast-description" rows={4} maxLength={4000} value={form.description} onChange={(e) => set({ description: e.target.value })} className={INPUT} /></Field>
      <CategoryFields form={form} set={set} meta={meta} />
      <div className="grid sm:grid-cols-2">
        <Field id="podcast-language" label="Language">
          <select id="podcast-language" value={form.language} onChange={(e) => set({ language: e.target.value })} className={INPUT}>
            {(meta?.languages ?? [form.language]).map((l) => <option key={l} value={l}>{new Intl.DisplayNames(undefined, { type: 'language' }).of(l) ?? l}</option>)}
          </select>
        </Field>
        <Field id="podcast-type" label="Type" hint="Serial: listened to in order, oldest first.">
          <select id="podcast-type" value={form.type} onChange={(e) => set({ type: e.target.value === 'serial' ? 'serial' : 'episodic' })} className={INPUT}><option value="episodic">Episodic</option><option value="serial">Serial</option></select>
        </Field>
      </div>
      <Field id="podcast-owner-email" label="Owner email" hint="Goes only into the feed's owner field, where Apple and Spotify send the code that proves the show is yours."><input id="podcast-owner-email" type="email" maxLength={320} {...text('ownerEmail')} /></Field>
      <Field id="podcast-owner-name" label="Owner name"><input id="podcast-owner-name" maxLength={255} {...text('ownerName')} /></Field>
      <Field id="podcast-website" label="Website"><input id="podcast-website" type="url" placeholder="https://" maxLength={2000} {...text('website')} /></Field>
      <div className="space-y-2 p-4 text-[15px]">
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.explicit} onChange={(e) => set({ explicit: e.target.checked })} className="h-4 w-4 accent-black" /> Explicit content</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.locked} onChange={(e) => set({ locked: e.target.checked })} className="h-4 w-4 accent-black" /> Locked: other hosts cannot import this feed without you</label>
      </div>
    </>
  );
}

function DeletePodcast({ id }: { id: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const remove = async () => {
    const r = await podcastApi.remove(id);
    if (r.ok) router.push('/dashboard/library?tab=podcasts'); else setError(r.message);
  };
  return (
    <div className="flex flex-wrap items-center gap-2 p-4">
      {confirming
        ? <><p className="text-[14px] text-[#4A4E55]">The feed stops working and every episode file is deleted.</p><button type="button" onClick={() => void remove()} className="rounded-full border-2 border-black bg-[#FF3B1F] px-4 py-2 text-[14px] font-semibold text-white">Delete podcast for good</button><button type="button" onClick={() => setConfirming(false)} className={BTN_SECONDARY}>Keep</button></>
        : <button type="button" onClick={() => setConfirming(true)} className={BTN_SECONDARY}>Delete podcast</button>}
      {error && <p role="alert" className="w-full text-[14px] text-[#B42A12]">{error}</p>}
    </div>
  );
}

export function PodcastDetails({ podcast, onSaved }: { podcast: Podcast; onSaved: () => void }) {
  const [form, setForm] = useState<Form>(() => formOf(podcast));
  const [meta, setMeta] = useState<PodcastMeta | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void podcastApi.meta().then((r) => { if (r.ok) setMeta(r.body); }); }, []);
  const set = (p: Partial<Form>) => { setForm((f) => ({ ...f, ...p })); setStatus(''); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await podcastApi.update(podcast.id, form);
    setBusy(false);
    setStatus(r.ok ? 'Saved. Podcast apps pick up the change the next time they check the feed.' : r.message);
    if (r.ok) onSaved();
  };
  return (
    <section aria-labelledby="podcast-details">
      <h2 id="podcast-details" className="font-tape-display text-[26px] font-medium">Details</h2>
      <form onSubmit={save} className={`mt-3 ${LIST_CARD}`}>
        <CoverUpload podcast={podcast} onSaved={onSaved} />
        <ShowFields form={form} set={set} meta={meta} />
        <div className="flex flex-wrap items-center gap-3 p-4">
          <button type="submit" disabled={busy || !form.title.trim()} className={BTN_PRIMARY}>{busy ? 'Saving' : 'Save details'}</button>
          <p role="status" className="text-[14px] text-[#4A4E55]">{status}</p>
        </div>
        <DeletePodcast id={podcast.id} />
      </form>
    </section>
  );
}
