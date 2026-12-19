'use client';

import { useState } from 'react';
import { Check, Pencil, Plus, X } from 'lucide-react';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { BTN_SECONDARY, FOCUS, ICON_BTN_SM, INPUT } from '@/components/tape/ui';
import type { ShowAction } from './useStudioShow';

/**
 * One-press banners in the Lower third card. Pattern: StreamYard puts a name
 * banner one click away for each person in the studio and keeps a saved
 * banner list per broadcast; Riverside builds name tags from the guest's own
 * name. So each person on stage gets a button that fires their display name
 * with their title (set by the host, a producer or the person), and the
 * setup keeps a short list of saved banners that comes back next show.
 * Pressing never asks; editing a title is inline (Linear's in-place edit).
 */

type Run = (a: ShowAction) => Promise<boolean>;
export interface Person { id: string; name: string }
export interface Banner { title: string; subtitle: string }

const ROW = 'flex items-center gap-2 rounded-[14px] border-[1.5px] border-black bg-white p-1.5 pl-3';
const FIRE_PILL = `${BTN_SECONDARY} min-h-11 shrink-0 max-sm:min-h-12`;

function PersonRow({ person, title, busy, onFire, onTitle }: { person: Person; title: string; busy: boolean; onFire: () => void; onTitle: (t: string) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(title);
  const save = async () => { if (await onTitle(text.trim())) setEditing(false); };
  if (editing) {
    return (
      <form className={ROW} onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input autoFocus aria-label={`Title for ${person.name}`} value={text} maxLength={60} placeholder="Title, role or handle" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setEditing(false); setText(title); } }} className={`${INPUT} min-h-10 flex-1 !py-1.5`} />
        <button type="submit" disabled={busy} aria-label="Save title" className={ICON_BTN_SM}><Check className="h-4 w-4" /></button>
      </form>
    );
  }
  return (
    <div className={ROW}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold">{person.name}</p>
        <p className="truncate text-[12px] text-[#4A4E55]">{title || 'No title'}</p>
      </div>
      <button type="button" aria-label={`Edit ${person.name}'s title`} title="Edit title" onClick={() => { setText(title); setEditing(true); }} className={ICON_BTN_SM}><Pencil className="h-3.5 w-3.5" /></button>
      <button type="button" disabled={busy} onClick={onFire} aria-label={`Show banner: ${person.name}`} className={FIRE_PILL}>Show</button>
    </div>
  );
}

/** A name banner for each person on stage. */
export function PersonBanners({ people, titles, busy, run, fire }: { people: Person[]; titles: Record<string, string>; busy: boolean; run: Run; fire: (b: Banner) => void }) {
  if (people.length === 0) return null;
  return (
    <div role="group" aria-label="On stage" className="space-y-1.5">
      <p className="text-[13px] font-semibold text-[#4A4E55]">On stage</p>
      {people.map((p) => (
        <PersonRow key={p.id} person={p} title={titles[p.id] ?? ''} busy={busy}
          onFire={() => fire({ title: p.name, subtitle: titles[p.id] ?? '' })}
          onTitle={(title) => run({ type: 'title', userId: p.id, title })} />
      ))}
    </div>
  );
}

const MAX_SAVED = 20;

/** The setup's saved banners: press to show, x to remove, "Save" keeps what is typed in the fields. */
export function SavedBanners({ sessionId, saved, draft, busy, fire, notify }: { sessionId: string; saved: Banner[]; draft: Banner; busy: boolean; fire: (b: Banner) => void; notify: (m: string) => void }) {
  const [saving, setSaving] = useState(false);
  const write = async (next: Banner[]) => {
    setSaving(true);
    const res = await api.put<never>(`/api/sessions/${sessionId}/show/banners`, { banners: next });
    setSaving(false);
    if (!res.success) { logger.warn('[show] banners not saved', { message: res.message }); notify(res.message || 'Could not save the banners.'); }
  };
  const title = draft.title.trim();
  const known = saved.some((b) => b.title === title && b.subtitle === draft.subtitle.trim());
  return (
    <div role="group" aria-label="Saved banners" className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-semibold text-[#4A4E55]">Saved banners</p>
        <button type="button" disabled={saving || !title || known || saved.length >= MAX_SAVED} onClick={() => void write([...saved, { title, subtitle: draft.subtitle.trim() }])}
          title="Keep the name and second line below in this setup" className={`flex min-h-9 items-center gap-1 rounded-full px-2 text-[13px] font-medium underline-offset-4 hover:underline disabled:opacity-40 max-sm:min-h-11 ${FOCUS}`}>
          <Plus className="h-3.5 w-3.5" aria-hidden /> Save typed banner
        </button>
      </div>
      {saved.length === 0 && <p className="text-[12px] text-[#4A4E55]">Type a name below and save it to keep it with this setup.</p>}
      <ul className="flex flex-wrap gap-1.5">
        {saved.map((b) => (
          <li key={`${b.title}|${b.subtitle}`} className="flex items-center rounded-full border-[1.5px] border-black bg-white">
            <button type="button" disabled={busy} onClick={() => fire(b)} title={b.subtitle || undefined} className={`min-h-11 max-w-[220px] truncate rounded-l-full pl-3.5 pr-2 text-[14px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}>{b.title}</button>
            <button type="button" disabled={saving} aria-label={`Remove ${b.title}`} onClick={() => void write(saved.filter((x) => x !== b))} className={`grid min-h-11 w-9 place-items-center rounded-r-full hover:bg-[#F6F7F8] ${FOCUS}`}><X className="h-3.5 w-3.5" /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}
