'use client';

import { useCallback, useEffect, useState } from 'react';
import { Monitor, ShieldCheck } from 'lucide-react';
import { BTN_SECONDARY, CHIP } from '../../ui';
import { Group } from '../parts';
import { endSignIn, getSignIns, METHOD_LABEL, type SignInRow } from '@/lib/auth/twoStepApi';
import { LinesSkeleton } from '../../states/Skeleton';
import { SignOutEverywhere } from '../AccountSections';

/**
 * Recent sign-ins: Google's "Your devices" and GitHub's sessions list. Each
 * row says the device ("Chrome on macOS"), the rough place (the country, from
 * the connection; never an address), when, and how; the browser you are on
 * is marked, and any other one still signed in can be signed out here. Sign
 * out everywhere sits under the list, where someone worried looks.
 */

const ago = (iso: string): string => {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

function SignInLine({ row, onEnd }: { row: SignInRow; onEnd: (id: string) => void }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3" data-testid="sign-in-row">
      <div className="flex min-w-0 items-start gap-3">
        <Monitor size={18} aria-hidden className="mt-0.5 shrink-0" />
        <div className="min-w-0">
          <p className="text-[15px] font-medium">{row.device} {row.current && <span className={`${CHIP} ml-1`}>This browser</span>}</p>
          <p className="text-[14px] text-[#4A4E55]">
            {row.place} · <time dateTime={row.at}>{ago(row.at)}</time> · {METHOD_LABEL[row.method]}
            {row.twoStep && <> · <ShieldCheck size={13} aria-hidden className="inline align-[-2px]" /> code</>}
            {!row.active && ' · Signed out'}
          </p>
        </div>
      </div>
      {row.active && !row.current && <button type="button" onClick={() => onEnd(row.id)} className={BTN_SECONDARY}>Sign out</button>}
    </li>
  );
}

export function RecentSignIns() {
  const [rows, setRows] = useState<SignInRow[] | null>(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(async () => { const r = await getSignIns(); if (r.ok) setRows(r.value); else setProblem(r.message); }, []);
  useEffect(() => { void load(); }, [load]);
  const end = async (id: string) => {
    const r = await endSignIn(id);
    if (!r.ok) { setProblem(r.message); return; }
    setRows((xs) => xs?.map((x) => (x.id === id ? { ...x, active: false } : x)) ?? null);
  };
  return (
    <Group title="Recent sign-ins">
      {!rows && !problem && <div className="p-5"><LinesSkeleton label="Loading recent sign-ins" lines={3} /></div>}
      {rows && rows.length === 0 && <p className="px-5 py-4 text-[14px] text-[#4A4E55]">No sign-ins recorded yet. They show here from your next sign-in.</p>}
      {rows && rows.length > 0 && <ul aria-label="Recent sign-ins" className="divide-y divide-[#E3E5E8]">{rows.map((r) => <SignInLine key={r.id} row={r} onEnd={(id) => void end(id)} />)}</ul>}
      {problem && <p role="alert" className="px-5 py-3 text-[14px] text-[#C42A14]">{problem}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <p className="max-w-[460px] text-[14px] text-[#4A4E55]">Something you do not recognise? Sign out everywhere, then change your password.</p>
        <SignOutEverywhere />
      </div>
    </Group>
  );
}
