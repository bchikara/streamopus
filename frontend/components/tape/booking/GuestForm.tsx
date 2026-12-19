'use client';

import { useId } from 'react';
import { ImageUp } from 'lucide-react';
import { INPUT } from '../ui';
import type { PublicPage, Question } from '@/lib/booking/api';
import { ReleaseFields, ReleaseText, type ReleaseValue } from './ReleaseSign';

/**
 * The guest's details on the booking page (Podmatch's guest profile in a
 * form: name, email, short bio, headshot, what they would like to talk
 * about), then the host's own questions, then the release. Only name and
 * email are required unless the host made a question required.
 */

export interface GuestDraft {
  name: string; email: string; bio: string; topics: string; answers: Record<string, string>;
  photo: File | null; release: ReleaseValue; website: string;
}

export const emptyDraft = (): GuestDraft => ({ name: '', email: '', bio: '', topics: '', answers: {}, photo: null, release: { agree: false, signedName: '' }, website: '' });

const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function QuestionField({ q, value, onChange }: { q: Question; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const label = <label htmlFor={id} className="block text-[14px] font-medium">{q.label}{q.required ? '' : <span className="font-normal text-[#4A4E55]"> (optional)</span>}</label>;
  if (q.kind === 'choice') {
    return <div className="space-y-1">{label}<select id={id} value={value} required={q.required} onChange={(e) => onChange(e.target.value)} className={INPUT}><option value="">Choose…</option>{q.options?.map((o) => <option key={o} value={o}>{o}</option>)}</select></div>;
  }
  if (q.kind === 'long') return <div className="space-y-1">{label}<textarea id={id} value={value} required={q.required} maxLength={1000} rows={3} onChange={(e) => onChange(e.target.value)} className={INPUT} /></div>;
  return <div className="space-y-1">{label}<input id={id} value={value} required={q.required} maxLength={1000} onChange={(e) => onChange(e.target.value)} className={INPUT} /></div>;
}

function PhotoField({ photo, onChange }: { photo: File | null; onChange: (f: File | null, problem?: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[14px] font-medium">Headshot <span className="font-normal text-[#4A4E55]">(optional; JPG, PNG or WebP, up to 2 MB)</span></label>
      <label className="flex cursor-pointer items-center gap-2 rounded-[12px] border-[1.5px] border-dashed border-[#C9CDD2] bg-white px-3 py-2.5 text-[15px] hover:border-black focus-within:border-black">
        <ImageUp size={16} aria-hidden /> {photo ? photo.name : 'Choose a photo'}
        <input id={id} type="file" accept={PHOTO_TYPES.join(',')} className="sr-only" data-testid="headshot-input" onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          if (f && f.size > 2 * 1024 * 1024) return onChange(null, 'Photos can be up to 2 MB.');
          if (f && !PHOTO_TYPES.includes(f.type)) return onChange(null, 'Use a JPG, PNG or WebP photo.');
          onChange(f);
        }} />
      </label>
    </div>
  );
}

export function GuestForm({ page, draft, onChange, onProblem }: { page: PublicPage; draft: GuestDraft; onChange: (d: GuestDraft) => void; onProblem: (m: string) => void }) {
  const ids = useId();
  const set = (patch: Partial<GuestDraft>) => onChange({ ...draft, ...patch });
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={`${ids}-n`} className="block text-[14px] font-medium">Your name</label>
          <input id={`${ids}-n`} required value={draft.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} className={INPUT} autoComplete="name" data-testid="guest-name" />
        </div>
        <div className="space-y-1">
          <label htmlFor={`${ids}-e`} className="block text-[14px] font-medium">Email</label>
          <input id={`${ids}-e`} required type="email" value={draft.email} maxLength={200} onChange={(e) => set({ email: e.target.value })} className={INPUT} autoComplete="email" data-testid="guest-email" />
        </div>
      </div>
      <div className="space-y-1">
        <label htmlFor={`${ids}-b`} className="block text-[14px] font-medium">Short bio <span className="font-normal text-[#4A4E55]">(optional, how the host introduces you)</span></label>
        <textarea id={`${ids}-b`} rows={3} value={draft.bio} maxLength={1000} onChange={(e) => set({ bio: e.target.value })} className={INPUT} />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${ids}-t`} className="block text-[14px] font-medium">What would you like to talk about? <span className="font-normal text-[#4A4E55]">(optional)</span></label>
        <textarea id={`${ids}-t`} rows={3} value={draft.topics} maxLength={2000} onChange={(e) => set({ topics: e.target.value })} className={INPUT} data-testid="guest-topics" />
      </div>
      <PhotoField photo={draft.photo} onChange={(f, problem) => { set({ photo: f }); if (problem) onProblem(problem); }} />
      {page.questions.map((q) => <QuestionField key={q.id} q={q} value={draft.answers[q.id] ?? ''} onChange={(v) => set({ answers: { ...draft.answers, [q.id]: v } })} />)}
      {/* Hidden from people; bots fill it (the server refuses a filled one). */}
      <input tabIndex={-1} aria-hidden="true" autoComplete="off" value={draft.website} onChange={(e) => set({ website: e.target.value })} className="absolute -left-[9999px] h-px w-px opacity-0" name="website" />
      {page.release && (
        <section aria-label="Guest release" className="space-y-3 rounded-[20px] bg-[#F6F7F8] p-4">
          <p className="text-[15px] font-semibold">{page.release.name}</p>
          <ReleaseText release={page.release} />
          <ReleaseFields value={draft.release} onChange={(release) => set({ release })} optional />
        </section>
      )}
    </div>
  );
}
