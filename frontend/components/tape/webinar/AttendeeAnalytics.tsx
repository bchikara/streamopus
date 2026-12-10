'use client';

import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { BTN_SECONDARY } from '../ui';
import { downloadAnalyticsCsv, loadAnalytics, type Analytics, type AttendeeRow } from './analyticsApi';

/**
 * Attendee analytics on the webinar page, for the host only (the backend
 * answers 404 to anyone else). The pattern: Livestorm's funnel (registered,
 * attended, replay) as a row of plain numbers on top; Zoom's attendee report
 * (join, leave, time watched) as the table; Adobe Connect's per-person
 * engagement score with its formula written out under the table, so the
 * number is never a black box. Times are the viewer's own clock; the CSV is
 * the same rows in UTC.
 */

const clock = (ms: number | null) => (ms === null ? '' : new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));
const mins = (sec: number) => `${Math.round(sec / 60)} min`;

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-[132px] flex-1 rounded-[16px] bg-[#F6F7F8] p-4">
      <p className="text-[13px] text-[#4A4E55]">{label}</p>
      <p className="mt-1 font-tape-display text-[28px] font-medium tabular-nums leading-none">{value}</p>
      {hint && <p className="mt-1 text-[12px] text-[#4A4E55]">{hint}</p>}
    </div>
  );
}

function Stats({ a }: { a: Analytics }) {
  const s = a.summary;
  const t = s.totals;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" data-testid="analytics-stats">
        <Stat label="Registered" value={String(s.registered)} />
        <Stat label="Attended live" value={String(s.attended)} hint={`${s.attendanceRate}% of registered`} />
        <Stat label="Watched the replay" value={String(s.replayViewers)} />
        <Stat label="Most watching at once" value={String(s.peak)} hint={s.peakAt ? `at ${clock(s.peakAt)}` : undefined} />
        <Stat label="Average time live" value={`${s.avgLiveMinutes} min`} hint={`of ${s.showMinutes} min`} />
        <Stat label="Average engagement" value={String(s.avgScore)} hint="out of 100" />
      </div>
      <p className="text-[14px] text-[#4A4E55]">{t.chat} chat messages, {t.questions} questions, {t.upvotes} upvotes, {t.votes} poll votes, {t.hands} raised hands.</p>
    </div>
  );
}

/** The registration answers under the name, one short line (also columns in the CSV). */
function Answers({ answers }: { answers?: AttendeeRow['answers'] }) {
  const given = (answers ?? []).filter((a) => a.value && a.value !== 'No');
  if (!given.length) return null;
  return <p data-testid="attendee-answers" className="mt-1 max-w-[320px] text-[13px] text-[#2B2E33]">{given.map((a) => `${a.label}: ${a.value}`).join(' · ')}</p>;
}

function Row({ r }: { r: AttendeeRow }) {
  const n = (v: number) => <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{v}</td>;
  return (
    <tr>
      <td className="px-4 py-3"><p className="font-medium">{r.name}</p><p className="text-[13px] text-[#4A4E55]">{r.email}</p><Answers answers={r.answers} /></td>
      <td className="whitespace-nowrap px-3 py-3 tabular-nums">{r.attended ? `${clock(r.joinedAt)} - ${clock(r.leftAt)}` : <span className="text-[#6B6F76]">Did not attend</span>}</td>
      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{mins(r.liveSec)}</td>
      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{r.replaySec ? mins(r.replaySec) : ''}</td>
      {n(r.chat)}{n(r.questions)}{n(r.upvotes)}{n(r.votes)}{n(r.hands)}
      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{r.score}</td>
    </tr>
  );
}

function Table({ rows }: { rows: AttendeeRow[] }) {
  const th = 'px-3 py-3 font-medium';
  return (
    <div className="overflow-x-auto rounded-[20px] border-[1.5px] border-black bg-white">
      <table className="w-full min-w-[900px] text-left text-[14px]" data-testid="analytics-table">
        <thead className="border-b border-[#E3E5E8] text-[13px] text-[#4A4E55]">
          <tr>
            <th className="px-4 py-3 font-medium">Name</th><th className={th}>Joined - left</th><th className={`${th} text-right`}>Live</th><th className={`${th} text-right`}>Replay</th>
            <th className={`${th} text-right`}>Chat</th><th className={`${th} text-right`}>Questions</th><th className={`${th} text-right`}>Upvotes</th>
            <th className={`${th} text-right`}>Votes</th><th className={`${th} text-right`}>Hands</th><th className="px-4 py-3 text-right font-medium">Score</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E3E5E8]">{rows.map((r) => <Row key={r.id} r={r} />)}</tbody>
      </table>
    </div>
  );
}

export function AttendeeAnalytics({ sessionId, title }: { sessionId: string; title: string }) {
  const { data, error, loading, retry } = useApiData<Analytics>(`webinar-analytics:${sessionId}`, () => loadAnalytics(sessionId), { pollMs: 60_000 });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (loading) return <RowsSkeleton label="Loading attendee analytics" rows={3} frame={false} />;
  if (!data) return error ? <LoadFailed error={error} what="attendee analytics" onRetry={retry} compact /> : null;
  const csv = async () => {
    setBusy(true); setNote(null);
    if (!(await downloadAnalyticsCsv(sessionId, title).catch(() => false))) setNote('The export did not download. Try again.');
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      <Stats a={data} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || !data.rows.length} onClick={() => void csv()} className={BTN_SECONDARY}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Attendees CSV</button>
        {note && <p role="status" className="text-[14px] text-[#4A4E55]">{note}</p>}
      </div>
      {data.rows.length === 0
        ? <p className="rounded-[16px] border-2 border-dashed border-[#C9CDD2] p-6 text-center text-[15px] text-[#4A4E55]">Numbers show here once people register and watch.</p>
        : <Table rows={data.rows} />}
      <p className="text-[13px] text-[#4A4E55]" data-testid="score-explained"><span className="font-semibold text-black">How the engagement score works.</span> {data.scoreExplained} Only you can see this page; it is kept and deleted with the registrants.</p>
    </div>
  );
}
