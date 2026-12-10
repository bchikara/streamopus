'use client';

import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ImagePlus, Loader2, Plus, Trash2 } from 'lucide-react';
import { BTN_SECONDARY, ICON_BTN_SM, INPUT, LIST_CARD } from '../ui';
import { uploadPicture } from './pageApi';
import { apiUrl, type AgendaItem, type Speaker } from './api';

/**
 * Speakers (photo, name, title, short bio) and the agenda (time, title, one
 * line), for the branded registration page. Same list idiom as the question
 * editor: rows in a white card, Up/Down to reorder, a trash button to remove.
 * Limits match the server (backend utils/webinarPageRules.ts).
 */

export const MAX_SPEAKERS = 8;
export const MAX_AGENDA = 20;

function moved<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

function RowTools({ name, i, count, onMove, onRemove }: { name: string; i: number; count: number; onMove: (by: -1 | 1) => void; onRemove: () => void }) {
  return (
    <div className="flex gap-1.5">
      <button type="button" disabled={i === 0} onClick={() => onMove(-1)} aria-label={`Move ${name} up`} className={ICON_BTN_SM}><ArrowUp size={15} /></button>
      <button type="button" disabled={i === count - 1} onClick={() => onMove(1)} aria-label={`Move ${name} down`} className={ICON_BTN_SM}><ArrowDown size={15} /></button>
      <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className={ICON_BTN_SM}><Trash2 size={15} /></button>
    </div>
  );
}

function PhotoButton({ photo, name, onPhoto }: { photo: string; name: string; onPhoto: (url: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true); setNote(null);
    const r = await uploadPicture(f);
    setBusy(false);
    if ('url' in r) onPhoto(r.url); else setNote(r.error);
  };
  return (
    <div className="flex flex-col items-center gap-1">
      <button type="button" onClick={() => input.current?.click()} aria-label={`${photo ? 'Change' : 'Add'} ${name || 'speaker'}'s photo`} className="grid h-14 w-14 place-items-center overflow-hidden rounded-full border-[1.5px] border-black bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">
        {/* eslint-disable-next-line @next/next/no-img-element -- the host's own upload */}
        {busy ? <Loader2 size={16} className="animate-spin" /> : photo ? <img src={apiUrl(photo)} alt="" className="h-full w-full object-cover" /> : <ImagePlus size={16} />}
      </button>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void pick(e.target.files?.[0])} />
      {note && <p role="alert" className="max-w-[120px] text-center text-[12px] text-[#C42A14]">{note}</p>}
    </div>
  );
}

export function SpeakersEditor({ speakers, onChange }: { speakers: Speaker[]; onChange: (s: Speaker[]) => void }) {
  const set = (i: number, p: Partial<Speaker>) => onChange(speakers.map((s, j) => (j === i ? { ...s, ...p } : s)));
  return (
    <div className="space-y-3">
      {speakers.length > 0 && (
        <ul className={LIST_CARD} aria-label="Speakers">
          {speakers.map((s, i) => (
            <li key={i} className="flex gap-3 p-4">
              <PhotoButton photo={s.photo} name={s.name} onPhoto={(photo) => set(i, { photo })} />
              <div className="grid flex-1 gap-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  <input aria-label="Speaker name" placeholder="Name" maxLength={80} value={s.name} onChange={(e) => set(i, { name: e.target.value })} className={INPUT} />
                  <input aria-label="Speaker title" placeholder="Title, for example Head of Growth, Acme" maxLength={120} value={s.title} onChange={(e) => set(i, { title: e.target.value })} className={INPUT} />
                </div>
                <textarea aria-label="Speaker bio" placeholder="A short bio" rows={2} maxLength={600} value={s.bio} onChange={(e) => set(i, { bio: e.target.value })} className={INPUT} />
              </div>
              <RowTools name={s.name || 'speaker'} i={i} count={speakers.length} onMove={(by) => onChange(moved(speakers, i, by))} onRemove={() => onChange(speakers.filter((_, j) => j !== i))} />
            </li>
          ))}
        </ul>
      )}
      <button type="button" disabled={speakers.length >= MAX_SPEAKERS} onClick={() => onChange([...speakers, { name: '', title: '', bio: '', photo: '' }])} className={BTN_SECONDARY}><Plus size={15} /> Add a speaker</button>
    </div>
  );
}

export function AgendaEditor({ agenda, onChange }: { agenda: AgendaItem[]; onChange: (a: AgendaItem[]) => void }) {
  const set = (i: number, p: Partial<AgendaItem>) => onChange(agenda.map((a, j) => (j === i ? { ...a, ...p } : a)));
  return (
    <div className="space-y-3">
      {agenda.length > 0 && (
        <ul className={LIST_CARD} aria-label="Agenda">
          {agenda.map((a, i) => (
            <li key={i} className="flex flex-wrap items-start gap-2 p-4 sm:flex-nowrap">
              <input aria-label="Time" placeholder="10:00" maxLength={20} value={a.at} onChange={(e) => set(i, { at: e.target.value })} className={`${INPUT} sm:!w-28`} />
              <div className="grid flex-1 gap-2">
                <input aria-label="Agenda item" placeholder="Welcome and introductions" maxLength={120} value={a.title} onChange={(e) => set(i, { title: e.target.value })} className={INPUT} />
                <input aria-label="Details" placeholder="Details (optional)" maxLength={300} value={a.detail} onChange={(e) => set(i, { detail: e.target.value })} className={INPUT} />
              </div>
              <RowTools name={a.title || 'agenda item'} i={i} count={agenda.length} onMove={(by) => onChange(moved(agenda, i, by))} onRemove={() => onChange(agenda.filter((_, j) => j !== i))} />
            </li>
          ))}
        </ul>
      )}
      <button type="button" disabled={agenda.length >= MAX_AGENDA} onClick={() => onChange([...agenda, { at: '', title: '', detail: '' }])} className={BTN_SECONDARY}><Plus size={15} /> Add an agenda item</button>
    </div>
  );
}
