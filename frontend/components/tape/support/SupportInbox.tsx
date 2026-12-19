'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { useApiData } from '@/lib/net/useApiData';
import { loadInbox, type InboxList, type InboxView } from '@/lib/support/inboxApi';
import { EMPTY, Summary, ThreadRows, ViewList } from './InboxList';
import { InboxThread } from './InboxThread';
import { NoticeEditor } from './NoticeEditor';

/**
 * The Cue team's support inbox (/support/inbox). Three panes like Help Scout
 * and Front: views, the conversations in that view, then the open
 * conversation with its details; one pane at a time on a phone. Plain's
 * habit of sorting "waiting" by who waited longest, with a chip that goes
 * red past the reply-time promise. The list refreshes every 30 s while the
 * tab is visible. Only people in SUPPORT_STAFF_IDS get in (server-checked).
 */

function SetupLine({ data }: { data: InboxList }) {
  const off = [
    !data.setup.email && 'email to the team (SUPPORT_EMAIL)',
    !data.setup.inbound && 'replies by email (SUPPORT_INBOUND_*)',
  ].filter(Boolean);
  return (
    <p className="text-[12px] leading-relaxed text-[#6B6F76]">
      Promise shown to people: a reply within {data.replyPromise}.
      {off.length > 0 && <> Not set up: {off.join(', ')}.</>}
      {data.setup.helpdesk && ' Also copied to the outside help desk.'}
    </p>
  );
}

function NoAccess() {
  return (
    <div className="mx-auto max-w-[520px] px-5 py-20 text-center">
      <h1 className="font-tape-display text-[28px] font-semibold">Support inbox</h1>
      <p className="mt-3 text-[15px] text-[#4A4E55]">This page is for the Cue support team. If you need help, choose Talk to a person (the life ring at the top of every page).</p>
    </div>
  );
}

export function SupportInbox() {
  const router = useRouter();
  const params = useSearchParams();
  const [view, setView] = useState<InboxView>('waiting');
  const [selected, setSelected] = useState<string | null>(params.get('thread'));
  const [now, setNow] = useState(() => Date.now());
  const list = useApiData(`support-inbox:${view}`, () => loadInbox(view), { pollMs: 30_000 });
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t); }, []);

  const open = useCallback((id: string | null) => {
    setSelected(id);
    router.replace(id ? `/support/inbox?thread=${id}` : '/support/inbox', { scroll: false });
  }, [router]);
  const { retry } = list;

  if (list.error && !list.data && (list.error.kind === 'missing' || list.error.kind === 'denied')) {
    return <main className={`${tapeFontVars} min-h-screen bg-white font-tape text-black`}><AppBar /><NoAccess /></main>;
  }
  const data = list.data;
  const row = data?.threads.find((r) => r.id === selected);

  return (
    <main className={`${tapeFontVars} flex h-[100dvh] flex-col bg-white font-tape text-black`}>
      <AppBar />
      <div className="mx-auto grid min-h-0 w-full max-w-[1600px] flex-1 grid-cols-[minmax(0,1fr)] lg:grid-cols-[220px_340px_minmax(0,1fr)]">
        <div className={`flex flex-col gap-4 border-[#E3E5E8] px-4 py-4 lg:border-r ${selected ? 'max-lg:hidden' : ''}`}>
          <h1 className="font-tape-display text-[22px] font-semibold">Support inbox</h1>
          <ViewList view={view} counts={data?.counts} onView={(v) => { setView(v); }} />
          {data && <NoticeEditor notice={data.notice} onChanged={retry} />}
          {data && <SetupLine data={data} />}
        </div>
        <div className={`min-h-0 overflow-y-auto border-[#E3E5E8] lg:border-r ${selected ? 'max-lg:hidden' : ''}`}>
          {data?.summary && <Summary s={data.summary} promise={data.replyPromise} />}
          {list.error && !data ? <div className="p-4"><LoadFailed error={list.error} what="the inbox" onRetry={retry} /></div>
            : !data ? <div className="p-4"><RowsSkeleton label="Loading conversations" /></div>
              : <ThreadRows rows={data.threads} selected={selected} now={now} onOpen={open} empty={EMPTY[view]} />}
        </div>
        <div className={`min-h-0 ${selected ? '' : 'max-lg:hidden'}`}>
          {selected && data ? (
            <InboxThread key={selected} id={selected} changedAt={row?.updatedAt} team={data.team} now={now} onBack={() => open(null)} onChanged={retry} />
          ) : (
            <p className="grid h-full place-items-center p-8 text-center text-[14px] text-[#4A4E55]">Pick a conversation.</p>
          )}
        </div>
      </div>
    </main>
  );
}
