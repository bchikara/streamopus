'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { isFailure, shareActivity, type ActivityLine } from '@/lib/review/api';
import { FOCUS } from '../ui';

/**
 * A review link's activity (tracker collab-share-activity). Frame.io's share
 * activity and Loom's "who watched": a folded "Activity" line in the link's
 * row; opening it lists who did what and when, newest first, in plain words.
 * Names are what the reviewer typed (or their account name); nothing about
 * where they were.
 */

const WORDS: Record<ActivityLine['kind'], string> = {
  opened: 'opened the link', viewed: 'played it', commented: 'commented', downloaded: 'downloaded the file',
  approved: 'approved', changes_requested: 'asked for changes',
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function LinkActivity({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<ActivityLine[] | null>(null);
  const [problem, setProblem] = useState('');
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    const r = await shareActivity(id);
    if (isFailure(r)) setProblem(r.error); else { setLines(r); setProblem(''); }
  };
  return (
    <div className="text-[12px]">
      <button type="button" aria-expanded={open} data-testid="share-activity-open" onClick={() => void toggle()} className={`inline-flex items-center gap-1 rounded-full px-2 py-1 font-medium text-[#4A4E55] hover:bg-[#F1F2F4] hover:text-black ${FOCUS}`}>
        Activity <ChevronDown size={12} aria-hidden className={open ? 'rotate-180' : ''} />
      </button>
      {open && (
        <div className="mt-1 rounded-[12px] bg-[#F6F7F8] p-2" data-testid="share-activity">
          {problem && <p role="status" className="text-[#C42A14]">{problem}</p>}
          {!problem && lines === null && <p className="text-[#6B6F76]">Loading…</p>}
          {lines?.length === 0 && <p className="text-[#6B6F76]">Nobody has opened this link yet.</p>}
          {lines && lines.length > 0 && (
            <ul className="max-h-[180px] space-y-1 overflow-y-auto">
              {lines.map((l, i) => (
                <li key={`${l.at}-${i}`} data-testid="share-activity-line" className="flex gap-2">
                  <span className="min-w-0 flex-1 truncate"><span className="font-semibold text-black">{l.name || 'Someone'}</span>{l.signedIn ? '' : ' (guest)'} {WORDS[l.kind]}</span>
                  <span className="shrink-0 tabular-nums text-[#6B6F76]">{when(l.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
