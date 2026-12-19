'use client';

import { useState } from 'react';
import { RotateCw, Timer } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { BTN_SECONDARY, LIST_CARD } from '@/components/tape/ui';
import { STATE_LABEL, guestSummary, spoken, type DestinationHealth, type GuestRow, type Quality, type StreamHealth } from '@/lib/studio/streamHealth';
import type { StreamHealthState } from '@/hooks/useStreamHealth';
import { Sparkline } from './Sparkline';

/**
 * The Health panel for the host and producers (tracker stream-health).
 * References: Restream and StreamYard list each destination with its own
 * state and a reconnect action; OBS's Stats dock shows frame rate, dropped
 * frames and bitrate; Meet and Riverside name the person whose connection is
 * weak instead of showing raw numbers. Pattern kept: one calm status line on
 * top, a row per destination, trend lines rather than tables, and red only
 * for a destination that really failed.
 * Stream delay and backup ingest (tracker stream-abr-delay-failover):
 * Twitch's dashboard and OBS name a delay right on the stream it applies to,
 * so a delayed destination carries a quiet "Delayed by 30 s" chip on its own
 * row, never a banner. A drop and its recovery stay on the row too, the way
 * YouTube Live Control Room's stream health lists "Stream reconnected": the
 * row reads Reconnecting while it is down and "Reconnected to YouTube after
 * 4 s" for a minute after, with no retry counter as the main text.
 */

const TONE_TEXT = { idle: 'text-[#4A4E55]', ok: 'text-black', warn: 'text-black', fail: 'text-[#C42A14]' } as const;
const DOT = { idle: 'bg-[#C9CDD2]', ok: 'bg-[#C7F000] ring-1 ring-black', warn: 'bg-[#F2B544]', fail: 'bg-[#FF3B1F]' } as const;
const STATE_TONE = { connecting: 'warn', live: 'ok', reconnecting: 'warn', failed: 'fail', ended: 'idle' } as const;
const FORMAT = { landscape: '16:9', portrait: '9:16', square: '1:1' } as const;

function Dot({ tone }: { tone: keyof typeof DOT }) {
  return <span aria-hidden className={`mt-[7px] inline-block h-2 w-2 shrink-0 rounded-full ${DOT[tone]}`} />;
}

function DestinationRow({ d, several, onRetry, busy }: { d: DestinationHealth; several: boolean; onRetry: () => void; busy: boolean }) {
  const tone = STATE_TONE[d.state];
  const name = d.platform === 'Custom' ? d.host || 'Custom' : d.platform;
  return (
    <li className="flex items-start gap-2.5 px-3 py-2.5">
      <Dot tone={tone} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-[14px]">
          <span className="font-medium">{name}</span>
          {several && <span className="text-[12px] text-[#4A4E55]">{FORMAT[d.format]}</span>}
          <span className={`text-[13px] ${tone === 'fail' ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>{STATE_LABEL[d.state]}</span>
          {d.delayText && <span data-testid="delay-chip" className="inline-flex items-center gap-1 rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[12px] text-black ring-1 ring-[#E3E5E8]"><Timer size={12} aria-hidden />{d.delayText}</span>}
          {d.onBackup && <span className="text-[12px] text-[#4A4E55]">Backup server</span>}
        </p>
        {d.text && <p className="text-[13px] text-[#4A4E55]">{d.text}</p>}
        <p className="text-[12px] text-[#6B6F76]">Live {spoken(d.liveSec)}{d.reconnects ? ` · came back ${d.reconnects} time${d.reconnects === 1 ? '' : 's'}` : ''}</p>
        {d.canRetry && (
          <button type="button" onClick={onRetry} disabled={busy} className={`${BTN_SECONDARY} mt-2 min-h-9 py-1 text-[13px]`}>
            <RotateCw size={14} aria-hidden className={busy ? 'animate-spin' : ''} /> Retry this destination
          </button>
        )}
      </div>
    </li>
  );
}

function OutputCard({ health }: { health: StreamHealth }) {
  const now = health.updatedAt;
  const warn = new Set(health.alerts.filter((a) => a.severity === 'warn').map((a) => a.kind));
  if (health.outputs.length === 0) {
    return <p className="rounded-[20px] bg-white px-4 py-3 text-[13px] text-[#4A4E55] ring-1 ring-[#E3E5E8]">{health.destinations.length ? 'Waiting for the stream page to report.' : 'Go live to see the stream’s frame rate, data and sound.'}</p>;
  }
  return (
    <>
      {health.outputs.map((o) => {
        const last = o.samples[o.samples.length - 1];
        const dropped = o.samples.reduce((n, s) => n + s.dropped, 0);
        return (
          <section key={o.format} aria-label={`Stream output ${FORMAT[o.format]}`} className="space-y-2 rounded-[20px] border-[1.5px] border-black bg-white p-3">
            {health.outputs.length > 1 && <p className="text-[12px] font-medium text-[#4A4E55]">{FORMAT[o.format]}</p>}
            <Sparkline label="Data in" value={last ? `${last.kbps} kbps` : '-'} points={o.samples.map((s) => ({ at: s.at, v: s.kbps }))} now={now} tone={warn.has('bitrate') ? 'warn' : 'ok'} />
            <Sparkline label="Frame rate" value={last ? `${Math.round(last.fps)} fps` : '-'} points={o.samples.map((s) => ({ at: s.at, v: s.fps }))} now={now} range={{ min: 0, max: 60 }} tone={warn.has('fps') ? 'warn' : 'ok'} />
            <Sparkline label="Sound" value={last ? (last.levelDb <= -60 ? 'Silent' : `${last.levelDb} dB`) : '-'} points={o.samples.map((s) => ({ at: s.at, v: s.levelDb }))} now={now} range={{ min: -70, max: 0 }} tone={warn.has('silence') ? 'warn' : 'ok'} />
            <p className="text-[12px] text-[#6B6F76]">{dropped ? `${dropped} late frame${dropped === 1 ? '' : 's'} in the last 5 minutes` : 'No late frames in the last 5 minutes'}</p>
          </section>
        );
      })}
    </>
  );
}

function GuestsCard({ rows, line }: { rows: GuestRow[]; line: string }) {
  return (
    <section aria-label="Guests' connections" className="space-y-2">
      <h3 className="px-1 text-[13px] font-semibold">Guests</h3>
      <p className="px-1 text-[13px] text-[#4A4E55]">{line}</p>
      {rows.length > 0 && (
        <ul className={LIST_CARD}>
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2 text-[14px]">
              <span className="truncate">{r.name}</span>
              <span className={`text-[13px] ${r.tone === 'fail' ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>{r.label}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function StreamHealthPanel({ isOpen, onClose, state, guests }: {
  isOpen: boolean;
  onClose: () => void;
  state: StreamHealthState;
  guests: ReadonlyArray<{ id: string; name: string; quality: Quality }>;
}) {
  const { health, retry, retrying } = state;
  const [error, setError] = useState<string | null>(null);
  const status = health?.status ?? { tone: 'idle' as const, text: 'Not live.' };
  const dests = (health?.destinations ?? []).filter((d) => d.state !== 'ended');
  const several = new Set(dests.map((d) => d.format)).size > 1;
  const { line, rows } = guestSummary(guests);
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" docked title="Stream health">
      <div className="space-y-4 bg-[#F6F7F8] p-3 pb-6">
        <p role="status" className={`flex items-start gap-2 px-1 text-[15px] font-medium ${TONE_TEXT[status.tone]}`}><Dot tone={status.tone} /> {status.text}</p>
        {dests.length > 0 && (
          <section aria-label="Destinations" className="space-y-2">
            <h3 className="px-1 text-[13px] font-semibold">Destinations</h3>
            <ul className={LIST_CARD}>
              {dests.map((d) => (
                <DestinationRow key={d.id} d={d} several={several} busy={retrying === d.id} onRetry={() => { setError(null); void retry(d.id).then(setError); }} />
              ))}
            </ul>
            {error && <p className="px-1 text-[13px] text-[#4A4E55]">{error}</p>}
          </section>
        )}
        <section aria-label="Stream output" className="space-y-2">
          <h3 className="px-1 text-[13px] font-semibold">Output</h3>
          {health ? <OutputCard health={health} /> : <p className="px-1 text-[13px] text-[#4A4E55]">Checking the stream.</p>}
        </section>
        <GuestsCard rows={rows} line={line} />
      </div>
    </Sheet>
  );
}
