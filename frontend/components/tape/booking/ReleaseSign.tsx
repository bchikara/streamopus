'use client';

import { useId, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { BTN_PRIMARY_SM, CHECKBOX, INPUT } from '../ui';
import type { ReleaseText, Signed } from '@/lib/booking/api';

/**
 * The guest release, signed by typing a full name and ticking "I agree"
 * (DocuSign / Dropbox Sign's typed signature, Riverside-style guest
 * paperwork done before the day). The exact text is shown in a scrolling
 * box; the signature is recorded with the time, version and country on the
 * server. Once signed it reads "Signed by Sam Lee on ..." and never asks
 * again.
 */

export interface ReleaseValue { agree: boolean; signedName: string }

export function ReleaseText({ release }: { release: ReleaseText }) {
  return (
    <div tabIndex={0} aria-label={`${release.name}, version ${release.version}`} className="max-h-[220px] overflow-y-auto whitespace-pre-line rounded-[12px] border-[1.5px] border-[#E3E5E8] bg-white p-3 text-[14px] leading-relaxed text-[#2B2E33] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
      {release.text}
    </div>
  );
}

/** The agree box and typed name, controlled by the form around it. */
export function ReleaseFields({ value, onChange, optional }: { value: ReleaseValue; onChange: (v: ReleaseValue) => void; optional?: boolean }) {
  const id = useId();
  return (
    <div className="space-y-2">
      <label className="flex items-start gap-2 text-[14px]">
        <input type="checkbox" checked={value.agree} onChange={(e) => onChange({ ...value, agree: e.target.checked })} className={`${CHECKBOX} mt-1`} data-testid="release-agree" />
        <span>I have read the release and agree to it.</span>
      </label>
      <label htmlFor={`${id}-sig`} className="block text-[14px] font-medium">Type your full name to sign{optional ? <span className="font-normal text-[#4A4E55]"> (or sign later, before the show)</span> : null}</label>
      <input id={`${id}-sig`} value={value.signedName} onChange={(e) => onChange({ ...value, signedName: e.target.value })} maxLength={80} autoComplete="name"
        className={`${INPUT} font-tape-display text-[18px]`} data-testid="release-name" />
    </div>
  );
}

export function SignedLine({ signed }: { signed: Signed }) {
  const when = new Date(signed.signedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <p role="status" data-testid="release-signed" className="flex items-center gap-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px]">
      <Check size={16} aria-hidden /> Signed by <span className="font-semibold">{signed.signedName}</span> on {when} (version {signed.version}).
    </p>
  );
}

/** A release to sign on its own (booking link, green room), with its button. */
export function ReleaseSignCard({ release, signed, onSign }: { release: ReleaseText; signed: Signed | null; onSign: (name: string) => Promise<string | null> }) {
  const [value, setValue] = useState<ReleaseValue>({ agree: false, signedName: '' });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  if (signed) return <SignedLine signed={signed} />;
  const go = async () => {
    if (!value.agree) { setNote('Tick the box to agree to the release.'); return; }
    if (value.signedName.trim().length < 2) { setNote('Type your full name to sign.'); return; }
    setBusy(true); setNote('');
    const problem = await onSign(value.signedName.trim());
    if (problem) setNote(problem);
    setBusy(false);
  };
  return (
    <div className="space-y-3" data-testid="release-card">
      <ReleaseText release={release} />
      <ReleaseFields value={value} onChange={setValue} />
      <div className="flex justify-end">
        <button type="button" onClick={() => void go()} disabled={busy} className={BTN_PRIMARY_SM} data-testid="release-sign">
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Sign the release
        </button>
      </div>
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
    </div>
  );
}
