'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { BTN_SECONDARY, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { isOnAir, needsMe, waitingCount, type InteractAction, type InteractView, type LeaderRow } from '@/lib/studio/interact';
import { PollCard } from './PollCard';
import { PollComposer } from './PollComposer';
import { QaTab } from './QaTab';
import type { StudioInteract } from './useInteract';

/**
 * Polls and Q&A in one docked side panel (Slido's sidebar in Zoom/Teams: two
 * tabs, one active poll on top, Q&A below an ask box). Nothing pops over the
 * stage: a new poll lights the tab instead, so a guest on camera is never
 * interrupted mid-sentence (Zoom's poll pop-up is the pattern rejected).
 * Refusals show as one calm line at the top and clear themselves.
 * The same panel serves the crew (create, moderate, put on stream, export)
 * and guests (vote, ask, upvote); the server decides what each one receives.
 */

type Tab = 'polls' | 'qa';

const NOTICE_MS = 5_000;

function Leaderboard({ rows }: { rows: LeaderRow[] }) {
  if (!rows.length) return null;
  return (
    <section aria-label="Quiz leaderboard" className="rounded-[20px] border-[1.5px] border-black/10 bg-white p-4">
      <h3 className="mb-2 font-tape-display text-[15px] font-medium">Leaderboard</h3>
      <ol className="space-y-1 text-[14px]">
        {rows.map((r, i) => (
          <li key={r.userId} className="flex items-center gap-2">
            <span className="w-5 tabular-nums text-[#4A4E55]">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate">{r.name}</span>
            <span className="tabular-nums font-semibold">{r.score}/{r.answered}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function PollsTab({ view, crew, act }: { view: InteractView; crew: boolean; act: (a: InteractAction) => Promise<boolean> }) {
  const [writing, setWriting] = useState(false);
  // The live poll first, then drafts (crew), then closed ones, newest first.
  const rank = { open: 0, draft: 1, closed: 2 } as const;
  const polls = [...view.polls].reverse().sort((a, b) => rank[a.status] - rank[b.status]);
  return (
    <div className="space-y-3">
      {crew && (writing
        ? <PollComposer onCancel={() => setWriting(false)} onCreate={(draft) => act({ type: 'poll:create', draft })} />
        : <button type="button" onClick={() => setWriting(true)} className={`${BTN_SECONDARY} w-full`}><Plus size={15} aria-hidden="true" /> New poll</button>)}
      {polls.length === 0 && !writing && (
        <p className="px-1 text-[13px] text-[#4A4E55]">{crew ? 'Write polls before the show and launch them when the moment comes.' : 'No poll right now. When the host starts one, it shows up here.'}</p>
      )}
      {polls.map((p) => <PollCard key={p.id} poll={p} crew={crew} onAir={isOnAir(view, 'poll', p.id)} act={act} />)}
      <Leaderboard rows={view.leaderboard} />
    </div>
  );
}

export function InteractPanel({ isOpen, onClose, interact, crew, sessionId }: { isOpen: boolean; onClose: () => void; interact: StudioInteract; crew: boolean; sessionId: string }) {
  const [tab, setTab] = useState<Tab>('polls');
  const [notice, setNotice] = useState('');
  const { view, act: send } = interact;
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(''), NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [notice]);
  const act = useCallback(async (a: InteractAction) => {
    const r = await send(a);
    setNotice(r.ok ? '' : r.message || 'That did not go through.');
    return r.ok;
  }, [send]);
  const waiting = crew ? waitingCount(view) : 0;
  const tabs: Array<{ id: Tab; label: string; dot: boolean }> = [
    { id: 'polls', label: 'Polls', dot: !crew && needsMe(view) },
    { id: 'qa', label: waiting ? `Q&A · ${waiting}` : 'Q&A', dot: false },
  ];
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" width="sm:w-[380px]" docked title="Polls and Q&A">
      <div className="space-y-3 bg-[#F6F7F8] p-3 pb-6">
        <div role="tablist" aria-label="Polls or questions" className={SEGMENTED}>
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} aria-pressed={tab === t.id} onClick={() => setTab(t.id)} className={`${SEGMENT} relative flex-1`}>
              {t.label}
              {t.dot && <span aria-label="New poll" className="absolute right-3 top-1.5 h-2 w-2 rounded-full border border-black bg-[#C7F000]" />}
            </button>
          ))}
        </div>
        {notice && <p role="status" className="rounded-[12px] border-[1.5px] border-black/15 bg-white px-3 py-2 text-[13px]">{notice}</p>}
        {!view ? <p className="px-1 text-[13px] text-[#4A4E55]">Loading polls and questions.</p>
          : tab === 'polls' ? <PollsTab view={view} crew={crew} act={act} />
            : <QaTab view={view} crew={crew} sessionId={sessionId} act={act} />}
      </div>
    </Sheet>
  );
}
