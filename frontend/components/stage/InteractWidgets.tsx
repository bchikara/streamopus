'use client';

import type { Layer } from '@/lib/stage/scene';
import { airOfLayer } from '@/lib/stage/interactAir';

/**
 * Polls and questions as they go out on the stream (lib/stage/interactAir.ts).
 * Pattern from StreamYard's and Restream's on-stream polls and Slido's
 * "highlight on screen": results as horizontal bars that grow while votes come
 * in, the leading answer in the brand accent, a word cloud sized by count, and
 * a question as a lower-third card with the asker's name. Sizes are in
 * container units so they scale with the canvas like the other show graphics.
 */

const ENTER = '@keyframes cue-air-in{from{transform:translateY(6%);opacity:0}to{transform:none;opacity:1}}@media (prefers-reduced-motion: reduce){.cue-air{animation:none!important}}';

function Shell({ p, children }: { p: Layer['props']; children: React.ReactNode }) {
  return (
    <div className="cue-air flex h-full w-full flex-col overflow-hidden" style={{ background: String(p.background), color: String(p.color), borderRadius: '0.8cqw', padding: '1.2cqw 1.4cqw', gap: '0.7cqw', animation: p.enter ? 'cue-air-in 0.4s cubic-bezier(0.2,0.8,0.2,1) both' : undefined }}>
      <style>{ENTER}</style>
      {children}
    </div>
  );
}

function Bars({ air, p }: { air: Extract<NonNullable<ReturnType<typeof airOfLayer>>, { kind: 'poll' }>; p: Layer['props'] }) {
  const size = Number(p.size) || 2.2;
  const top = Math.max(0, ...air.options.map((o) => o.votes));
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center" style={{ gap: '0.6cqw' }}>
      {air.options.map((o, i) => {
        const lead = air.quiz && air.status === 'closed' ? o.correct : o.votes > 0 && o.votes === top;
        return (
          <div key={i} className="relative overflow-hidden" style={{ borderRadius: '0.5cqw', background: 'rgba(255,255,255,0.12)', padding: '0.5cqw 0.9cqw' }}>
            <div className="absolute inset-y-0 left-0" style={{ width: `${o.pct}%`, background: lead ? String(p.accent) : 'rgba(255,255,255,0.28)', transition: 'width 0.6s cubic-bezier(0.2,0.8,0.2,1)' }} />
            <div className="relative flex items-baseline justify-between" style={{ gap: '1cqw', fontSize: `${size * 0.62}cqw`, fontWeight: 600, color: lead ? '#0A0A0A' : undefined }}>
              <span className="truncate">{o.label}</span>
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{o.pct}%</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Cloud({ words, p }: { words: Array<{ text: string; count: number }>; p: Layer['props'] }) {
  const size = Number(p.size) || 2.2;
  const max = Math.max(1, ...words.map((w) => w.count));
  return (
    <div className="flex min-h-0 flex-1 flex-wrap content-center items-center justify-center overflow-hidden" style={{ gap: '0.4cqw 1cqw' }}>
      {words.map((w, i) => (
        <span key={w.text} style={{ fontSize: `${size * (0.5 + (w.count / max) * 0.7)}cqw`, fontWeight: i === 0 ? 800 : 600, color: i === 0 ? String(p.accent) : undefined, lineHeight: 1.1 }}>{w.text}</span>
      ))}
      {words.length === 0 && <span style={{ fontSize: `${size * 0.55}cqw`, opacity: 0.75 }}>Answers appear here</span>}
    </div>
  );
}

export function PollAirView({ p }: { p: Layer['props'] }) {
  const air = airOfLayer(p);
  if (!air || air.kind !== 'poll') return null;
  const size = Number(p.size) || 2.2;
  const footer = `${air.voters} ${air.voters === 1 ? 'vote' : 'votes'}${air.status === 'closed' ? ' · Final' : ''}`;
  return (
    <Shell p={p}>
      <span style={{ fontSize: `${size * 0.45}cqw`, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: String(p.accent) }}>{air.quiz ? 'Quiz' : 'Poll'}</span>
      <span style={{ fontSize: `${size * 0.78}cqw`, fontWeight: 700, lineHeight: 1.15 }}>{air.question}</span>
      {air.pollKind === 'words' ? <Cloud words={air.words} p={p} /> : <Bars air={air} p={p} />}
      <span style={{ fontSize: `${size * 0.45}cqw`, opacity: 0.8, fontVariantNumeric: 'tabular-nums' }}>{footer}</span>
    </Shell>
  );
}

export function QuestionAirView({ p }: { p: Layer['props'] }) {
  const air = airOfLayer(p);
  if (!air || air.kind !== 'question') return null;
  const size = Number(p.size) || 2.2;
  return (
    <div className="cue-air flex h-full w-full items-stretch overflow-hidden" style={{ background: String(p.background), color: String(p.color), borderRadius: '0.6cqw', animation: p.enter ? 'cue-air-in 0.4s cubic-bezier(0.2,0.8,0.2,1) both' : undefined }}>
      <style>{ENTER}</style>
      <span style={{ width: '0.6cqw', background: String(p.accent) }} />
      <div className="flex min-w-0 flex-col justify-center" style={{ padding: '0.8cqw 1.4cqw', gap: '0.4cqw' }}>
        <span style={{ fontSize: `${size * 0.48}cqw`, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: String(p.accent) }}>{air.name ? `Question from ${air.name}` : 'Question'}</span>
        <span className="line-clamp-3" style={{ fontSize: `${size * 0.85}cqw`, fontWeight: 650, lineHeight: 1.2 }}>{air.text}</span>
      </div>
    </div>
  );
}
