'use client';

import { useState } from 'react';
import { Lock } from 'lucide-react';
import { changeShare, isFailure } from '@/lib/review/api';
import type { ShareLinkView } from '@/lib/review/types';
import { BTN_PRIMARY_SM, FOCUS, INPUT } from '../ui';

/**
 * A review link's password, in the link's row (Frame.io's share settings,
 * Vimeo's review-link privacy): a lock chip when one is set, "Add password" /
 * "Change" opens one inline field, "Remove" clears it at once. Changing or
 * removing it closes pages already open; they ask again.
 */

export const PASS_MIN = 4;

export function PasswordField({ value, onChange, testId = 'share-password' }: { value: string; onChange: (v: string) => void; testId?: string }) {
  return (
    <input type="password" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="new-password" maxLength={128} minLength={PASS_MIN}
      placeholder={`Password (at least ${PASS_MIN} characters)`} aria-label="Link password" data-testid={testId} className={`${INPUT} py-1.5 text-[13px]`} />
  );
}

export function LinkPassword({ s, onChanged }: { s: ShareLinkView; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState('');
  const save = async (password: string | null) => {
    const r = await changeShare(s.id, { password });
    if (isFailure(r)) { setProblem(r.error); return; }
    setProblem(''); setEditing(false); setValue('');
    onChanged();
  };
  const chip = `rounded-full px-2 py-1 ring-1 ring-[#E3E5E8] hover:ring-black ${FOCUS}`;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        {s.hasPassword && <span data-testid="share-has-password" className="inline-flex items-center gap-1 rounded-full bg-[#F6F7F8] px-2 py-1 font-medium"><Lock size={11} aria-hidden /> Password</span>}
        {!editing && <button type="button" data-testid="share-password-edit" onClick={() => setEditing(true)} className={chip}>{s.hasPassword ? 'Change password' : 'Add password'}</button>}
        {!editing && s.hasPassword && <button type="button" data-testid="share-password-remove" onClick={() => void save(null)} className={chip}>Remove password</button>}
      </div>
      {editing && (
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (value.length >= PASS_MIN) void save(value); }}>
          <PasswordField value={value} onChange={setValue} />
          <button type="submit" disabled={value.length < PASS_MIN} data-testid="share-password-save" className={BTN_PRIMARY_SM}>Save</button>
          <button type="button" onClick={() => { setEditing(false); setValue(''); }} className={`rounded-full px-2 py-1 text-[12px] text-[#4A4E55] hover:bg-[#F1F2F4] ${FOCUS}`}>Cancel</button>
        </form>
      )}
      {problem && <p role="status" className="text-[12px] text-[#C42A14]">{problem}</p>}
    </div>
  );
}
