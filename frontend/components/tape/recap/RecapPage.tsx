'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { BarChart3, CalendarPlus, Check, Pencil, Repeat, Scissors, Send } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { BTN_PRIMARY, BTN_SECONDARY } from '../ui';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { useApiData } from '@/lib/net/useApiData';
import { getData } from '@/lib/net/loadError';
import { useMyUpload } from '@/lib/recording/uploadProgressStore';
import type { UploadSummary } from '@/lib/recording/uploadProgress';
import { isMoving, lengthText, type PersonUpload, type Recap } from '@/lib/recap/recapView';
import { RecapPeople } from './RecapPeople';
import { RecapClips } from './RecapClips';

/**
 * The recap after a show (P1-1 post-stop next action; roles audit #22): the
 * host lands here from End instead of Today. Riverside's post-recording
 * screen (each person's upload, "safe to close"), Loom's after-recording page
 * (what is being made, one obvious next step) and StreamYard's broadcast
 * summary (peak viewers, chat, destinations), in that order: safe, coming,
 * how it went, what next. Polls while uploads or clips still move and stops
 * once everything has settled.
 */

const POLL_MS = 3000;

/** The host's own take is uploading from this tab: its live numbers beat the server's last report. */
function mineAsUpload(m: UploadSummary): PersonUpload | null {
  if (m.phase === 'uploading' || m.phase === 'recording') return { state: 'uploading', percent: m.percent, secondsLeft: m.secondsLeft, offline: m.offline };
  if (m.phase === 'finishing') return { state: 'finishing', percent: 100, secondsLeft: null, offline: false };
  if (m.phase === 'failed') return { state: 'failed', percent: null, secondsLeft: null, offline: false };
  return null;
}

function useRecap(sessionId: string) {
  const mine = useMyUpload();
  const [settled, setSettled] = useState(false);
  const local = mineAsUpload(mine);
  const q = useApiData<Recap>(`recap:${sessionId}`, () => getData(`/api/sessions/${sessionId}/recap`, (b) => b.recap as Recap), { pollMs: settled && !local ? undefined : POLL_MS });
  useEffect(() => { if (q.data) setSettled(q.data.settled); }, [q.data]);
  const recap = useMemo(() => {
    if (!q.data || !local) return q.data;
    return { ...q.data, people: q.data.people.map((p) => (p.role === 'host' ? { ...p, recorded: true, upload: local } : p)) };
  }, [q.data, local]);
  return { ...q, recap };
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[16px] bg-white p-3 ring-1 ring-[#E3E5E8]">
      <p className="text-[13px] text-[#4A4E55]">{label}</p>
      <p className="mt-0.5 font-tape-display text-[26px] font-medium leading-none tabular-nums">{value}</p>
    </div>
  );
}

function StreamCard({ stream }: { stream: NonNullable<Recap['stream']> }) {
  return (
    <section aria-labelledby="recap-stream" className="rounded-[20px] bg-[#F6F7F8] p-4 sm:p-5">
      <h2 id="recap-stream" className="font-tape-display text-[22px] font-medium leading-tight">The stream</h2>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat label="Peak viewers" value={stream.peak === null ? 'Not counted' : String(stream.peak)} />
        <Stat label="Chat messages" value={String(stream.chat)} />
        {stream.liveSec > 0 && <Stat label="Live for" value={lengthText(stream.liveSec)} />}
      </div>
      {stream.destinations.length > 0 && <p className="mt-3 text-[14px] text-[#4A4E55]">Went out to {stream.destinations.join(', ')}.</p>}
    </section>
  );
}

function NextSteps({ recap }: { recap: Recap }) {
  const id = recap.session.id;
  const next = recap.series?.next;
  const nextWhen = next ? new Date(next.start).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <section aria-labelledby="recap-next">
      <h2 id="recap-next" className="mb-3 text-[15px] font-semibold">Next</h2>
      <div className="flex flex-wrap gap-2">
        {/* One lime action on the page: once clips are ready the card's "See clips" is it. */}
        {recap.session.kind === 'show' && <Link href={`/dashboard/library/${id}?tab=moments`} className={recap.clips.state === 'ready' ? BTN_SECONDARY : BTN_PRIMARY}><Scissors size={16} aria-hidden /> Make clips</Link>}
        <Link href={`/dashboard/library/${id}`} className={BTN_SECONDARY}><Pencil size={15} aria-hidden /> Edit</Link>
        <Link href="/dashboard/publish" className={BTN_SECONDARY}><Send size={15} aria-hidden /> Publish</Link>
        {recap.session.kind === 'show' && recap.stream && <Link href={`/dashboard/engagement/${id}`} className={BTN_SECONDARY}><BarChart3 size={15} aria-hidden /> Engagement</Link>}
        {next
          ? <Link href="/dashboard/schedule" className={BTN_SECONDARY}><Repeat size={15} aria-hidden /> Next one: {nextWhen}</Link>
          : <Link data-testid="recap-schedule-next" href={`/dashboard/schedule?next=${id}`} className={BTN_SECONDARY}><CalendarPlus size={15} aria-hidden /> Schedule the next one</Link>}
      </div>
      {recap.series?.label && next && <p className="mt-2 text-[14px] text-[#4A4E55]">{recap.series.label}. Guests already have it in their calendar.</p>}
    </section>
  );
}

export function RecapPage({ sessionId }: { sessionId: string }) {
  const { recap, error, loading, retry } = useRecap(sessionId);
  const recorded = recap?.people.filter((p) => p.recorded).length ?? 0;
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="today" />
      <main className="mx-auto max-w-[880px] px-4 pb-20 pt-8 sm:px-8 sm:pt-12">
        {loading && !recap && <RowsSkeleton label="Loading the recap" rows={4} frame={false} />}
        {error && !recap && <LoadFailed error={error} what="the recap" onRetry={retry} />}
        {recap && (
          <div className="space-y-6">
            <header>
              <p className="flex items-center gap-2 text-[14px] font-medium"><span className="grid h-5 w-5 place-items-center rounded-full bg-[#C7F000] ring-1 ring-black"><Check size={12} strokeWidth={3} aria-hidden /></span> That&apos;s a wrap</p>
              <h1 data-testid="recap-title" className="mt-1 font-tape-display text-[40px] font-medium leading-none sm:text-[52px]">{recap.session.name}</h1>
              <p className="mt-2 text-[16px] text-[#4A4E55]">
                {lengthText(recap.session.lengthSec)} · {recap.people.length} {recap.people.length === 1 ? 'person' : 'people'}
                {recorded ? ` · ${recorded} recorded` : ''}{recap.takes.length > 1 ? ` · ${recap.takes.length} takes` : ''}
              </p>
            </header>
            <RecapPeople people={recap.people} />
            {recap.session.kind === 'show' && recap.takes.length > 0 && <RecapClips recap={recap} />}
            {recap.stream && <StreamCard stream={recap.stream} />}
            <NextSteps recap={recap} />
            {recap.people.some((p) => isMoving(p.upload)) && <p className="text-[14px] text-[#6B6F76]">This page updates by itself. Uploads carry on if you leave it.</p>}
          </div>
        )}
      </main>
    </div>
  );
}
