'use client';

import type { ReactNode } from 'react';
import { LIST_CARD } from '../ui';
import {
  EMPTY, clockOf, dropLine, kindLine, platformName, tipLine,
  type EngagementReport as Report, type StreamViewers,
} from '@/lib/engagement/report';

/**
 * The per-session engagement report (tracker ana-session-engagement). Research:
 * - YouTube Studio live analytics: concurrent viewers over time first, with
 *   peak and average beside it, then chat rate on the same clock.
 * - Twitch stream summary: average and max viewers, chatters, follows and
 *   subs, and where viewers came and left marked on the line.
 * - StreamElements stats: top chatters and tips by currency, never mixed.
 * Same chart style as the Library's viewer recap (one black line, a grey
 * baseline, no axes; numbers in text beside it; the chart describes itself
 * for screen readers). Every section shows only real readings and says so
 * plainly when it has none; nothing is drawn as a zero it never measured.
 */

const W = 640;
const H = 96;

function Section({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <section aria-label={title} data-testid={testId} className="space-y-2">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const Empty = ({ text }: { text: string }) => <p className="rounded-[16px] bg-[#F6F7F8] px-4 py-3 text-[14px] text-[#4A4E55]" data-testid="engagement-empty">{text}</p>;

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[12px] text-[#4A4E55]">{label}</dt>
      <dd className="font-tape-display text-[24px] tabular-nums">{value}</dd>
    </div>
  );
}

function path(values: ReadonlyArray<{ x: number; y: number }>, maxX: number, maxY: number): string {
  if (!values.length || maxX <= 0) return '';
  return values.map((v, i) => `${i ? 'L' : 'M'}${((v.x / maxX) * W).toFixed(1)},${(H - 2 - (v.y / Math.max(1, maxY)) * (H - 8)).toFixed(1)}`).join(' ');
}

function StreamChart({ s, chat }: { s: StreamViewers; chat: number[] }) {
  const spanSec = Math.max(30, s.points[s.points.length - 1].at / 1000, chat.length * 60);
  const viewers = path(s.points.map((p) => ({ x: p.at / 1000, y: p.n })), spanSec, s.peak);
  const chatMax = Math.max(1, ...chat);
  const chatLine = chat.some((n) => n > 0) ? path(chat.map((n, i) => ({ x: i * 60 + 30, y: n })), spanSec, chatMax) : '';
  const label = `Viewers over ${clockOf(spanSec)}: peak ${s.peak} at ${clockOf(s.peakAtSec)}, average ${s.avg}.${chatLine ? ' Dashed line: chat messages per minute.' : ''}${s.dropOffs.length ? ` ${s.dropOffs.map(dropLine).join('. ')}.` : ''}`;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-24 w-full" role="img" aria-label={label} data-testid="engagement-chart">
        <line x1="0" y1={H - 0.5} x2={W} y2={H - 0.5} stroke="#E3E5E8" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {chatLine && <path d={chatLine} fill="none" stroke="#9AA0A8" strokeWidth="1.25" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
        <path d={viewers} fill="none" stroke="#000" strokeWidth="1.75" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {s.dropOffs.map((d) => <line key={d.atSec} x1={(d.atSec / spanSec) * W} x2={(d.atSec / spanSec) * W} y1="0" y2={H} stroke="#FF3B1F" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
      </svg>
      <div className="mt-0.5 flex justify-between gap-3 text-[12px] tabular-nums text-[#6B6F76]" aria-hidden="true"><span>0:00</span>{chatLine && <span>Solid: viewers · dashed: chat per minute</span>}<span>{clockOf(spanSec)}</span></div>
    </div>
  );
}

function Viewers({ r }: { r: Report }) {
  const { overall, streams } = r.viewers;
  if (!overall) return <Empty text={r.session.live ? EMPTY.live : EMPTY.viewers} />;
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Peak watching" value={String(overall.peak)} />
        <Stat label="Average watching" value={String(overall.avg)} />
        <Stat label="Streams" value={String(streams.length)} />
        <Stat label="Drop-offs" value={String(streams.reduce((n, s) => n + s.dropOffs.length, 0))} />
      </dl>
      {streams.map((s, i) => (
        <div key={s.startedAt} className={`${LIST_CARD} space-y-2 p-4`}>
          <p className="text-[13px] text-[#4A4E55]">Stream {i + 1} · {new Date(s.startedAt).toLocaleString()}</p>
          <StreamChart s={s} chat={r.chat.perMinute[i] ?? []} />
          {s.dropOffs.length > 0 ? (
            <ul className="space-y-1 text-[14px]" aria-label="Drop-off points" data-testid="engagement-dropoffs">
              {s.dropOffs.map((d) => <li key={d.atSec} className="flex items-center gap-2"><span aria-hidden className="h-2 w-2 rounded-full bg-[#FF3B1F]" />{dropLine(d)}</li>)}
            </ul>
          ) : <p className="text-[13px] text-[#4A4E55]">No sharp drop-offs: viewers stayed through the stream.</p>}
        </div>
      ))}
      <p className="text-[12px] text-[#6B6F76]">Counts are read every 30 seconds from each destination that reports viewers; people on more than one destination are counted on each.</p>
    </div>
  );
}

function Chat({ r }: { r: Report }) {
  const c = r.chat;
  if (!c.total) return <Empty text={EMPTY.chat} />;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <dl className="grid grid-cols-2 gap-4">
        <Stat label="Chat messages" value={c.total.toLocaleString('en-US')} />
        {Object.entries(c.platforms).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p, n]) => <Stat key={p} label={platformName(p)} value={n.toLocaleString('en-US')} />)}
      </dl>
      <div>
        <h3 className="mb-1 text-[13px] font-medium text-[#4A4E55]">Top chatters</h3>
        <ol className={`${LIST_CARD} text-[14px]`} data-testid="engagement-chatters">
          {c.topChatters.map((t, i) => (
            <li key={`${t.platform}:${t.name}`} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate"><span className="tabular-nums text-[#6B6F76]">{i + 1}.</span> {t.name} <span className="text-[12px] text-[#6B6F76]">{platformName(t.platform)}</span></span>
              <span className="shrink-0 tabular-nums">{t.messages}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function Interact({ r }: { r: Report }) {
  const i = r.interact;
  if (!i.polls.length && !i.questions) return <Empty text={EMPTY.interact} />;
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Polls" value={String(i.polls.length)} />
        <Stat label="Votes" value={String(i.votes)} />
        <Stat label="Questions" value={String(i.questions)} />
        <Stat label="Answered" value={String(i.answered)} />
      </dl>
      {i.polls.length > 0 && (
        <ul className={`${LIST_CARD} text-[14px]`} aria-label="Polls">
          {i.polls.map((p, k) => <li key={k} className="flex justify-between gap-3 px-3 py-2"><span className="min-w-0 truncate">{p.question}</span><span className="shrink-0 tabular-nums text-[#4A4E55]">{p.voters} {p.voters === 1 ? 'vote' : 'votes'}{p.closed ? '' : ' · still open'}</span></li>)}
        </ul>
      )}
      {i.upvotes > 0 && <p className="text-[13px] text-[#4A4E55]">{i.upvotes} upvotes on questions.</p>}
    </div>
  );
}

function Alerts({ r }: { r: Report }) {
  const a = r.alerts;
  if (!a.total && !a.tips.length && !a.paidChat) return <Empty text={EMPTY.alerts} />;
  return (
    <div className="space-y-2 text-[14px]">
      {a.total > 0 && <p data-testid="engagement-alert-kinds">{Object.entries(a.byKind).map(([k, n]) => kindLine(k, n)).join(' · ')}</p>}
      {a.tips.length > 0 && <ul className="space-y-1" aria-label="Tips">{a.tips.map((t) => <li key={t.currency} className="font-medium">{tipLine(t)}</li>)}</ul>}
      {a.paidChat > 0 && <p className="text-[13px] text-[#4A4E55]">Includes {a.paidChat} paid chat message{a.paidChat === 1 ? '' : 's'} (Super Chats, Bits).</p>}
    </div>
  );
}

export function EngagementReport({ report }: { report: Report }) {
  return (
    <div className="space-y-8" data-testid="engagement-report">
      {!report.aired.length && <Empty text={EMPTY.aired} />}
      <Section title="Viewers" testId="engagement-viewers"><Viewers r={report} /></Section>
      <Section title="Chat" testId="engagement-chat"><Chat r={report} /></Section>
      <Section title="Polls and Q&A" testId="engagement-interact"><Interact r={report} /></Section>
      <Section title="Alerts and tips" testId="engagement-alerts"><Alerts r={report} /></Section>
    </div>
  );
}
