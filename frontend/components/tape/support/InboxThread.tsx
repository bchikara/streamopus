'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Mail } from 'lucide-react';
import { FOCUS, ICON_BTN_SM } from '../ui';
import { useApiData } from '@/lib/net/useApiData';
import { asLoadError } from '@/lib/net/loadError';
import { shortTime } from '@/lib/support/inboxFormat';
import {
  addStaffNote, loadStaffThread, sendStaffReply, updateStaffThread,
  type InboxPerson, type StaffMessage, type StaffNote, type StaffThread,
} from '@/lib/support/inboxApi';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { SlaChip } from './InboxList';
import { InboxComposer } from './InboxComposer';
import { InboxDetails } from './InboxDetails';

/**
 * One conversation for the team: messages and internal notes on one
 * timeline (Help Scout: notes sit between replies where they were written,
 * dashed so they never read as something the person saw), the composer, and
 * the details column. Reloads when the list says the thread changed; no
 * polling of its own, so the access log records real opens.
 */

type Item = { kind: 'message'; m: StaffMessage } | { kind: 'note'; n: StaffNote };

function MessageBubble({ m, now }: { m: StaffMessage; now: number }) {
  const team = m.from === 'team';
  return (
    <li className={`flex flex-col ${team ? 'items-end' : 'items-start'}`}>
      <span className="mb-0.5 flex items-center gap-1 text-[11px] font-medium text-[#4A4E55]">
        {team ? m.staff?.name ?? 'Cue team' : 'Them'}
        {m.via === 'email' && <><Mail size={11} aria-hidden /> by email</>}
        <span className="font-normal text-[#6B6F76]">{shortTime(m.createdAt, now)}</span>
      </span>
      <p className={`max-w-[80%] whitespace-pre-wrap break-words rounded-[14px] px-3 py-2 text-[14px] ${team ? 'bg-black text-white' : 'border-[1.5px] border-black bg-white text-black'}`}>{m.body}</p>
    </li>
  );
}

function NoteBubble({ n, now }: { n: StaffNote; now: number }) {
  return (
    <li className="flex flex-col items-stretch">
      <div className="rounded-[14px] border-[1.5px] border-dashed border-black bg-[#F6F7F8] px-3 py-2 text-[14px]">
        <p className="mb-0.5 text-[11px] font-medium text-[#4A4E55]">Note by {n.author.name}, only the team sees this <span className="font-normal text-[#6B6F76]">{shortTime(n.createdAt, now)}</span></p>
        <p className="whitespace-pre-wrap break-words">{n.body}</p>
      </div>
    </li>
  );
}

function Timeline({ thread, now }: { thread: StaffThread; now: number }) {
  const end = useRef<HTMLLIElement>(null);
  const items = useMemo<Item[]>(() => [
    ...thread.messages.map((m) => ({ kind: 'message' as const, m })),
    ...thread.notes.map((n) => ({ kind: 'note' as const, n })),
  ].sort((a, b) => Date.parse(a.kind === 'message' ? a.m.createdAt : a.n.createdAt) - Date.parse(b.kind === 'message' ? b.m.createdAt : b.n.createdAt)), [thread]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [items.length]);
  return (
    <ul className="flex flex-col gap-3 px-4 py-4">
      {items.map((it) => (it.kind === 'message' ? <MessageBubble key={it.m.id} m={it.m} now={now} /> : <NoteBubble key={it.n.id} n={it.n} now={now} />))}
      <li ref={end} aria-hidden="true" />
    </ul>
  );
}

interface Props { id: string; changedAt?: string; team: InboxPerson[]; now: number; onBack: () => void; onChanged: () => void }

export function InboxThread({ id, changedAt, team, now, onBack, onChanged }: Props) {
  const data = useApiData(`support-thread:${id}`, () => loadStaffThread(id), { refreshOnReconnect: false });
  const { retry, setData } = data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seen = useRef(changedAt);
  useEffect(() => { if (changedAt && seen.current && changedAt !== seen.current) retry(); seen.current = changedAt; }, [changedAt, retry]);

  const run = useCallback(async (work: () => Promise<StaffThread>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const thread = await work();
      setData((prev) => ({ thread, audit: prev?.audit ?? [] }));
      onChanged();
      return true;
    } catch (e) {
      setError(asLoadError(e).message || 'Not sent. Try again.');
      return false;
    } finally { setBusy(false); }
  }, [setData, onChanged]);

  if (data.error && !data.data) return <div className="p-6"><LoadFailed error={data.error} what="this conversation" onRetry={retry} /></div>;
  if (!data.data) return <div className="p-6"><LinesSkeleton label="Loading the conversation" /></div>;
  const { thread, audit } = data.data;

  return (
    <div className="grid h-full min-h-0 xl:grid-cols-[minmax(0,1fr)_300px]">
      <section aria-label={`Conversation with ${thread.row.person.name}`} className="flex min-h-0 flex-col xl:border-r xl:border-[#E3E5E8]">
        <header className="flex items-center gap-3 border-b border-[#E3E5E8] px-4 py-3">
          <button type="button" onClick={onBack} aria-label="Back to the list" className={`${ICON_BTN_SM} lg:hidden`}><ArrowLeft size={16} aria-hidden /></button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-tape-display text-[18px] font-semibold">{thread.row.person.name}</h2>
            <p className="text-[12px] text-[#4A4E55]">{thread.status === 'closed' ? 'Closed' : thread.row.state === 'waiting' ? 'Waiting for us' : 'Answered, waiting for them'}</p>
          </div>
          <SlaChip row={thread.row} now={now} />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto"><Timeline thread={thread} now={now} /></div>
        <InboxComposer
          key={thread.id}
          personName={thread.row.person.name}
          closed={thread.status === 'closed'}
          busy={busy}
          error={error}
          onReply={(body, close) => run(() => sendStaffReply(thread.id, body, close))}
          onNote={(body) => run(() => addStaffNote(thread.id, body))}
        />
      </section>
      <div className="border-t border-[#E3E5E8] xl:border-t-0">
        <InboxDetails
          thread={thread}
          audit={audit}
          team={team}
          busy={busy}
          now={now}
          onAssign={(to) => void run(() => updateStaffThread(thread.id, { assigneeId: to }))}
          onStatus={(s) => void run(() => updateStaffThread(thread.id, { status: s }))}
        />
      </div>
      <span className={`sr-only ${FOCUS}`} aria-live="polite">{busy ? 'Saving' : ''}</span>
    </div>
  );
}
