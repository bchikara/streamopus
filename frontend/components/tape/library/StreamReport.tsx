'use client';

import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { spoken } from '@/lib/studio/streamHealth';
import { when } from './data';

/**
 * How the live streams of this session went (backend services/streamHealth,
 * saved when a stream ends): per destination how long it was live and how
 * often it came back, and the worst moments with their time in the stream.
 * Restream's post-stream summary and OBS's log show the same: totals per
 * destination, then the rough spots. Calm grey text; red only for a
 * destination that ended failed. Hidden when the session never streamed.
 */

interface Dest { platform: string; host: string; format: string; liveSec: number; reconnects: number; failures: number; endState: string; lastReason?: string }
interface Worst { atSec: number; lengthSec: number; kind: string; severity: string; text: string }
interface Report { startedAt: string; endedAt: string; durationSec: number; destinations: Dest[]; worst: Worst[]; output: { avgFps: number | null; minFps: number | null; avgKbps: number | null; droppedFrames: number; silentSec: number } | null }

const REASON: Record<string, string> = { key: 'stream key not accepted', refused: 'platform refused', network: 'network', worker: 'stream server stopped', limit: 'time limit', unknown: 'stopped' };

function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function destLine(d: Dest): string {
  const parts = [`live ${spoken(d.liveSec)}`];
  if (d.reconnects) parts.push(`came back ${d.reconnects} time${d.reconnects === 1 ? '' : 's'}`);
  if (d.endState === 'failed') parts.push(`ended failed (${REASON[d.lastReason ?? 'unknown'] ?? 'stopped'})`);
  return parts.join(', ');
}

function OneReport({ r }: { r: Report }) {
  return (
    <li className="space-y-2 px-3 py-3">
      <p className="text-[13px] text-[#4A4E55]">{when(r.startedAt)} · {spoken(r.durationSec)}</p>
      <ul className="space-y-1">
        {r.destinations.map((d, i) => (
          <li key={i} className="text-[14px]">
            <span className="font-medium">{d.platform === 'Custom' ? d.host || 'Custom' : d.platform}</span>{' '}
            <span className={d.endState === 'failed' ? 'text-[#C42A14]' : 'text-[#4A4E55]'}>{destLine(d)}</span>
          </li>
        ))}
      </ul>
      {r.output && (
        <p className="text-[13px] text-[#4A4E55]">
          {r.output.avgFps !== null ? `${Math.round(r.output.avgFps)} fps on average (lowest ${Math.round(r.output.minFps ?? 0)})` : ''}
          {r.output.droppedFrames ? `, ${r.output.droppedFrames} late frames` : ', no late frames'}
          {r.output.silentSec ? `, ${spoken(r.output.silentSec)} without sound` : ''}.
        </p>
      )}
      {r.worst.length > 0 && (
        <div>
          <p className="text-[13px] font-medium">Worst moments</p>
          <ul className="mt-0.5 space-y-0.5">
            {r.worst.map((w, i) => (
              <li key={i} className="text-[13px] text-[#4A4E55]"><span className="tabular-nums">{clock(w.atSec)}</span> for {spoken(w.lengthSec)}: {w.text}</li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

export function StreamReports({ sessionKey }: { sessionKey: string }) {
  const isSession = !sessionKey.startsWith('rec-');
  const q = useApiData<Report[]>(isSession ? `stream-reports:${sessionKey}` : null, () => getData(`/api/livekit/stream-reports?sessionId=${encodeURIComponent(sessionKey)}`, (b) => (Array.isArray(b.reports) ? (b.reports as Report[]) : undefined)));
  if (!q.data?.length) return null;
  return (
    <section aria-label="Live streams">
      <h2 className="mb-2 text-[15px] font-semibold">Live stream</h2>
      <ul className="tape-list divide-y divide-[#E3E5E8] rounded-[20px] border-[1.5px] border-black bg-white">
        {q.data.map((r) => <OneReport key={r.startedAt} r={r} />)}
      </ul>
    </section>
  );
}
