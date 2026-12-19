'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { BTN_PRIMARY, CARD_PICK, FOCUS } from '../ui';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { COMPANY, COMPANY_LABEL, MAKING, MAKING_LABEL, type Company, type Making } from '@/lib/onboarding/defaults';
import { saveOnboarding, useApplyDefaults } from '@/lib/onboarding/useOnboarding';
import { useUserProfile } from '@/contexts/UserProfileContext';

/**
 * Two questions after sign-up, on one screen (Loom's and Descript's "what
 * will you use it for", Riverside's solo-or-guests): pick-cards, no typing,
 * one Continue and a Skip that is always there. The answers only set
 * starting points (home's keys, a first setup's template, countdown, camera
 * quality) and can be changed in Settings > What you make.
 */

function Choices<T extends string>({ label, options, labels, value, onPick }: { label: string; options: readonly T[]; labels: Record<T, { title: string; hint: string }>; value: T | null; onPick: (v: T) => void }) {
  return (
    <fieldset className="mt-8">
      <legend className="font-tape-display text-[24px] font-medium leading-tight">{label}</legend>
      <div role="radiogroup" aria-label={label} onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {options.map((o, i) => (
          <button key={o} type="button" role="radio" aria-checked={value === o} tabIndex={value === o || (value === null && i === 0) ? 0 : -1} onClick={() => onPick(o)}
            className={`px-4 py-3.5 text-left aria-checked:bg-[#C7F000] ${CARD_PICK}`}>
            <span className="block text-[17px] font-semibold">{labels[o].title}</span>
            <span className="mt-0.5 block text-[14px] text-[#4A4E55]">{labels[o].hint}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function StartQuestions() {
  const router = useRouter();
  const { user } = useUserProfile();
  const apply = useApplyDefaults();
  const [making, setMaking] = useState<Making | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [busy, setBusy] = useState<'save' | 'skip' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const done = async (skip: boolean) => {
    setBusy(skip ? 'skip' : 'save'); setError(null);
    const saved = skip ? await saveOnboarding({ skip: true }) : await saveOnboarding({ making: making!, company: company! });
    if (!saved) { setBusy(null); setError('Could not save that. Check your connection and try again.'); return; }
    if (saved.answers) apply(saved.answers);
    router.replace('/dashboard');
  };

  const first = user?.name?.split(' ')[0];
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <main className="mx-auto max-w-[860px] px-5 pb-20 pt-10 sm:px-8 sm:pt-16">
        <p className="text-[15px] font-medium text-[#4A4E55]">Two quick questions</p>
        <h1 className="mt-1 font-tape-display text-[clamp(2.2rem,4.4vw,3.4rem)] font-medium leading-[1.05] tracking-[-0.03em]">Welcome to Cue{first ? `, ${first}` : ''}</h1>
        <p className="mt-2 max-w-[56ch] text-[17px] text-[#4A4E55]">So home starts with what you need. You can change this any time in Settings.</p>
        <Choices label="What are you making?" options={MAKING} labels={MAKING_LABEL} value={making} onPick={setMaking} />
        <Choices label="Solo or with guests?" options={COMPANY} labels={COMPANY_LABEL} value={company} onPick={setCompany} />
        {error && <p role="alert" className="mt-6 text-[15px] text-[#7A1A0B]">{error}</p>}
        <div className="mt-10 flex flex-wrap items-center gap-4">
          <button type="button" disabled={!making || !company || busy !== null} onClick={() => void done(false)} className={BTN_PRIMARY}>
            {busy === 'save' && <Loader2 size={16} className="animate-spin" aria-hidden />} Continue
          </button>
          <button type="button" disabled={busy !== null} onClick={() => void done(true)} className={`rounded px-1 text-[15px] font-medium text-[#4A4E55] underline underline-offset-4 hover:text-black disabled:opacity-60 ${FOCUS}`}>
            Skip for now
          </button>
        </div>
      </main>
    </div>
  );
}
