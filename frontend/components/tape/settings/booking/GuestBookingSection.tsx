'use client';

import { useState } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../../states/LoadFailed';
import { LinesSkeleton } from '../../states/Skeleton';
import { BTN_PRIMARY_SM, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../../ui';
import { PageEditor } from './PageEditor';
import { ReleasesPart } from './ReleasesPart';
import { GuestsPart } from './GuestsPart';
import { createHostPage, loadHostPages, type HostPages } from '@/lib/booking/api';

/**
 * Settings > Guest booking: the guest list (what a host opens most), the
 * booking page of each show, and the releases guests sign. Three tabs in one
 * section, like Calendly's Scheduled events / Event types / Workflows.
 */

type Tab = 'guests' | 'pages' | 'releases';
const TABS: Array<[Tab, string]> = [['guests', 'Guests'], ['pages', 'Booking pages'], ['releases', 'Releases']];

function NewPage({ data, onMade }: { data: HostPages; onMade: () => void }) {
  const free = data.shows.filter((s) => !data.pages.some((p) => p.projectId === s.id));
  const [show, setShow] = useState('');
  const [note, setNote] = useState('');
  if (!free.length) return data.shows.length ? null : <p className="text-[14px] text-[#4A4E55]">Make a show first; each show can have one booking page.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Show" value={show || free[0].id} onChange={(e) => setShow(e.target.value)} className={`${INPUT} w-auto`} data-testid="new-page-show">
        {free.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <button type="button" className={BTN_PRIMARY_SM} data-testid="new-page" onClick={() => void createHostPage(show || free[0].id).then((r) => (r.ok ? onMade() : setNote(r.message)))}>Make a booking page</button>
      {note && <p role="status" className="w-full text-[14px] text-[#C42A14]">{note}</p>}
    </div>
  );
}

function Pages({ data, reload, setData }: { data: HostPages; reload: () => void; setData: (d: HostPages) => void }) {
  const showName = (id: string) => data.shows.find((s) => s.id === id)?.name ?? 'Show';
  return (
    <div className="space-y-4">
      {data.pages.map((p) => (
        <section key={p.id} className={LIST_CARD} aria-label={`Booking page for ${showName(p.projectId)}`}>
          <p className="px-5 pt-4 text-[15px] font-semibold">{showName(p.projectId)}</p>
          <PageEditor page={p} releases={data.releases.filter((r) => !r.archived)} onDeleted={reload}
            onSaved={(next) => setData({ ...data, pages: data.pages.map((x) => (x.id === next.id ? next : x)) })} />
        </section>
      ))}
      <NewPage data={data} onMade={reload} />
    </div>
  );
}

export function GuestBookingSection() {
  const [tab, setTab] = useState<Tab>('guests');
  const { data, error, loading, retry, setData } = useApiData<HostPages>('booking-pages', loadHostPages);
  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Guest booking" className={`${SEGMENTED} w-fit`}>
        {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)} className={SEGMENT} data-testid={`tab-${id}`}>{label}</button>)}
      </div>
      {tab === 'guests' && <GuestsPart />}
      {tab !== 'guests' && loading && <LinesSkeleton label="Loading" lines={4} />}
      {tab !== 'guests' && !data && error && <LoadFailed error={error} what="your booking pages" onRetry={retry} />}
      {tab === 'pages' && data && <Pages data={data} reload={retry} setData={setData} />}
      {tab === 'releases' && data && (
        <ReleasesPart releases={data.releases} showName={data.shows[0]?.name ?? 'my show'} onChange={(releases) => setData({ ...data, releases })} />
      )}
    </div>
  );
}
