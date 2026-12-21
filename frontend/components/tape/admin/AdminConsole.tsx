'use client';

import { useCallback, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { useApiData } from '@/lib/net/useApiData';
import { adminMe, searchPeople } from '@/lib/admin/adminApi';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { CHIP, FOCUS_INSET, INPUT, SEGMENT, SEGMENTED, SELECTED } from '../ui';
import { PersonDetail } from './PersonDetail';
import { ReportsPane } from './ReportsPane';
import { DmcaPane } from './DmcaPane';
import { AuditPane } from './AuditPane';
import { WhatsNewPane } from './WhatsNewPane';
import { FunnelPane } from './FunnelPane';

/**
 * The internal admin console (/admin). Stripe's dashboard and Retool's admin
 * panels: one search box that takes an email, a name, a workspace or an id,
 * the account on the right; the trust queue (reports, copyright notices) and
 * the audit log in tabs, the trial funnel (FunnelPane), and the What's new entries people see in the app bar. Plain and dense, in the shared tape styles. Staff
 * only: the server checks every request (the page only hides itself).
 */

type Tab = 'people' | 'reports' | 'dmca' | 'funnel' | 'whats-new' | 'audit';
const TABS: Array<{ id: Tab; label: string }> = [{ id: 'people', label: 'People' }, { id: 'reports', label: 'Reports' }, { id: 'dmca', label: 'Copyright' }, { id: 'funnel', label: 'Trial funnel' }, { id: 'whats-new', label: "What's new" }, { id: 'audit', label: 'Audit log' }];

function People({ selected, onOpen }: { selected: string | null; onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  const hits = useApiData(`admin-search:${asked}`, () => (asked.length >= 2 ? searchPeople(asked) : Promise.resolve([])));
  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div className="space-y-3">
        <form role="search" onSubmit={(e) => { e.preventDefault(); setAsked(q.trim()); }} className="relative">
          <Search size={16} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6B6F76]" />
          <input aria-label="Find a person" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Email, name, workspace or id" className={`${INPUT} pl-9`} />
        </form>
        <div className="rounded-[14px] border-[1.5px] border-black bg-white">
          {!asked ? <p className="p-3 text-[14px] text-[#6B6F76]">Search, then pick an account.</p>
            : hits.error && !hits.data ? <div className="p-3"><LoadFailed error={hits.error} what="results" onRetry={hits.retry} compact /></div>
              : !hits.data ? <div className="p-3"><RowsSkeleton label="Searching" /></div>
                : !hits.data.length ? <p className="p-3 text-[14px] text-[#6B6F76]">No one matches.</p>
                  : <ul className="divide-y divide-[#E3E5E8]">{hits.data.map((h) => (
                    <li key={h.id}><button type="button" data-testid={`person-${h.id}`} onClick={() => onOpen(h.id)} className={`w-full px-3 py-2 text-left ${selected === h.id ? SELECTED : 'hover:bg-[#F6F7F8]'} ${FOCUS_INSET}`}>
                      <span className="block truncate text-[14px] font-medium">{h.name || h.email}{h.suspended ? ' · suspended' : ''}</span>
                      <span className="block truncate text-[12px] opacity-80">{h.email} · {h.provider} · matched by {h.via}</span>
                    </button></li>))}</ul>}
        </div>
      </div>
      <div>{selected ? <PersonDetail key={selected} id={selected} /> : <p className="text-[14px] text-[#6B6F76]">Pick an account.</p>}</div>
    </div>
  );
}

function NoAccess() {
  return <div className="mx-auto max-w-[520px] px-5 py-20 text-center"><h1 className="font-tape-display text-[28px] font-semibold">Admin</h1><p className="mt-3 text-[15px] text-[#4A4E55]">This page is for the Cue team.</p></div>;
}

export function AdminConsole() {
  const router = useRouter();
  const params = useSearchParams();
  const me = useApiData('admin-me', adminMe);
  const [tab, setTab] = useState<Tab>(params.get('user') ? 'people' : ((params.get('tab') as Tab | null) ?? 'people'));
  const [person, setPerson] = useState<string | null>(params.get('user'));
  const openPerson = useCallback((id: string) => { setPerson(id); setTab('people'); router.replace(`/admin?user=${id}`, { scroll: false }); }, [router]);
  if (me.error && !me.data) {
    const denied = me.error.kind === 'missing' || me.error.kind === 'denied';
    return <main className={`${tapeFontVars} min-h-screen bg-white font-tape text-black`}><AppBar />{denied ? <NoAccess /> : <div className="p-6"><LoadFailed error={me.error} what="the console" onRetry={me.retry} /></div>}</main>;
  }
  return (
    <main className={`${tapeFontVars} min-h-screen bg-white font-tape text-black`}>
      <AppBar />
      <div className="mx-auto max-w-[1600px] space-y-4 px-4 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-tape-display text-[24px] font-semibold">Admin</h1>
          <span className={CHIP}>Every lookup and action is logged</span>
          <div role="tablist" aria-label="Admin" className={`${SEGMENTED} ml-auto`}>
            {TABS.map((t) => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} aria-pressed={tab === t.id} className={SEGMENT} onClick={() => setTab(t.id)}>{t.label}</button>)}
          </div>
        </div>
        {!me.data ? <RowsSkeleton label="Opening the console" />
          : tab === 'people' ? <People selected={person} onOpen={openPerson} />
            : tab === 'reports' ? <ReportsPane initial={params.get('report')} onPerson={openPerson} />
              : tab === 'dmca' ? <DmcaPane onPerson={openPerson} />
                : tab === 'funnel' ? <FunnelPane />
                : tab === 'whats-new' ? <WhatsNewPane />
                  : <AuditPane />}
      </div>
    </main>
  );
}
