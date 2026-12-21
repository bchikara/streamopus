'use client';

import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { spoken } from '@/lib/studio/streamHealth';
import {
  linePath, parseRecaps, statNumber, STATUS_TEXT, watchTimeText,
  type RecapDest, type ViewerRecap as Recap,
} from '@/lib/studio/viewers';
import { when } from './data';

/**
 * Who watched each live stream of this session (backend services/viewers,
 * tracker ana-live-viewers; owner 2026-11-11: a recap on the session, not an
 * Analytics page). Reference: YouTube Studio's post-stream summary and
 * Restream's per-event analytics both lead with peak and average concurrent
 * viewers, then watch time, then one line of viewers over time, split by
 * destination. Same chart style as the studio's health sparklines (one black
 * line, a grey baseline, no axes); the numbers are in text beside it, and the
 * chart carries its own description for screen readers. Destinations that
 * cannot report a number say why in one grey line. Hidden when the session
 * never streamed.
 */

const W = 320;
const H = 56;

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[12px] text-[#4A4E55]">{label}</dt>
      <dd className="font-tape-display text-[20px] tabular-nums">{value}</dd>
    </div>
  );
}

function Chart({ d, spanMs }: { d: RecapDest; spanMs: number }) {
  const path = linePath(d.points, spanMs, W, H);
  if (!path) return null;
  const s = d.summary;
  const peakAt = s.peakAt !== null ? ` at ${spoken(s.peakAt / 1000)} in` : '';
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-14 w-full" role="img"
        aria-label={`${d.label} viewers over ${spoken(spanMs / 1000)}: peak ${s.peak ?? 0}${peakAt}, average ${statNumber(s.avg ?? 0)}.`}>
        <line x1="0" y1={H - 0.5} x2={W} y2={H - 0.5} stroke="#E3E5E8" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <path d={path} fill="none" stroke="#000" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-0.5 flex justify-between text-[12px] tabular-nums text-[#6B6F76]" aria-hidden="true">
        <span>0:00</span><span>{spoken(spanMs / 1000)}</span>
      </div>
    </div>
  );
}

function DestRecap({ d, spanMs }: { d: RecapDest; spanMs: number }) {
  const s = d.summary;
  if (d.status !== 'counting' || s.peak === null) {
    return (
      <li className="px-3 py-3 text-[14px]">
        <span className="font-medium">{d.label}</span>{' '}
        <span className="text-[#4A4E55]">{STATUS_TEXT[d.status] || 'No viewer numbers.'}</span>
      </li>
    );
  }
  return (
    <li className="space-y-2 px-3 py-3" data-testid={`viewer-recap-${d.key}`}>
      <p className="text-[14px] font-medium">{d.label}</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
        <Stat label="Peak watching" value={statNumber(s.peak)} />
        <Stat label="Average watching" value={statNumber(s.avg ?? 0)} />
        <Stat label="Watch time" value={s.watchSec !== null ? watchTimeText(s.watchSec) : 'not known'} />
        {s.unique !== null && <Stat label="Different viewers" value={statNumber(s.unique)} />}
      </dl>
      <Chart d={d} spanMs={spanMs} />
    </li>
  );
}

function OneRecap({ r }: { r: Recap }) {
  const end = r.endedAt ? new Date(r.endedAt).getTime() : Date.now();
  const spanMs = Math.max(1000, end - new Date(r.startedAt).getTime());
  return (
    <li className="space-y-1 py-1">
      <p className="px-3 pt-2 text-[13px] text-[#4A4E55]">
        {when(r.startedAt)} · {r.live ? 'live now: numbers appear here when the stream ends' : spoken(spanMs / 1000)}
      </p>
      {!r.live && (
        <ul className="divide-y divide-[#E3E5E8]">
          {r.dests.map((d) => <DestRecap key={d.key} d={d} spanMs={spanMs} />)}
        </ul>
      )}
    </li>
  );
}

export function ViewerRecap({ sessionKey }: { sessionKey: string }) {
  const isSession = !sessionKey.startsWith('rec-');
  const q = useApiData<Recap[]>(isSession ? `viewer-stats:${sessionKey}` : null, () => getData(`/api/livekit/viewer-stats?sessionId=${encodeURIComponent(sessionKey)}`, (b) => parseRecaps(b.stats)));
  if (!q.data?.length) return null;
  return (
    <section aria-label="Viewers" data-testid="viewer-recap">
      <h2 className="mb-2 text-[15px] font-semibold">Viewers</h2>
      <ul className="tape-list divide-y divide-[#E3E5E8] rounded-[20px] border-[1.5px] border-black bg-white">
        {q.data.map((r) => <OneRecap key={r.startedAt} r={r} />)}
      </ul>
      <p className="mt-1.5 text-[12px] text-[#6B6F76]">Watch time is estimated from the counts taken every 30 seconds. People who watched on more than one destination are counted on each.</p>
    </section>
  );
}
