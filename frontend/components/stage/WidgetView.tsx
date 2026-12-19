'use client';

import { CustomFrame } from './CustomFrame';
import { useEffect, useState } from 'react';
import { DEFAULT_BRAND, type Brand } from '@/lib/stage/brand';
import type { Layer } from '@/lib/stage/scene';
import { TitleView } from './TitleView';
import { PollAirView, QuestionAirView } from './InteractWidgets';
import { ChatAirView } from './ChatAirWidget';
import { SocialView } from './SocialView';
import { BoardWidget } from './BoardView';
import { CodeView } from './CodeView';
import { ModelView } from './ModelView';
import { PackArt, styledGraphic, styledTicker } from './packArt/PackArt';
import { clockFace, clockOfProps, elapsedMs, showNow, type TimerFrom } from '@/lib/stage/showClock';

/**
 * Widgets Cue draws itself, inside the scene renderer, so they appear in the
 * preview, the stream and the recording alike (Streamlabs' Flair widgets,
 * docs/setups/07). Sizes are in container units so they scale with the canvas.
 */

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

const box = (bg: string): React.CSSProperties => ({ background: bg, borderRadius: '0.6cqw', padding: '0.6cqw 1.2cqw' });

/** The time a timed widget reads: the editor's own time when given, else the show clock (lib/stage/showClock.ts). */
function useShowTime(p: Layer['props'], at?: number): { now: number; given: boolean } {
  const wall = useNow(at === undefined);
  return at === undefined ? { now: showNow(p, wall), given: false } : { now: at, given: true };
}

function Countdown({ p, edit, at }: { p: Layer['props']; edit: boolean; at?: number }) {
  const { now } = useShowTime(p, at);
  const until = Number(p.until);
  // The Show panel's paused countdown (lib/stage/show.ts): a fixed time left.
  const paused = typeof p.paused === 'number' && p.paused >= 0 ? p.paused : null;
  const done = paused === null && until > 0 && until <= now;
  const text = paused !== null ? clockFace(paused) : until === 0 ? (edit ? 'Set a time' : '') : done ? String(p.text || 'Starting now') : clockFace(until - now);
  // No time set on air: nothing at all, not an empty backing box over the scene.
  if (!text && !p.title) return null;
  return <TimeFace p={p} text={text} />;
}

/** Title over big tabular numbers: the countdown's face, shared by the timer so both read alike. */
function TimeFace({ p, text }: { p: Layer['props']; text: string }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center text-center" style={{ color: String(p.color), ...box(String(p.background)) }}>
      {p.title && <span style={{ fontSize: `${Number(p.size) * 0.4}cqw`, fontWeight: 600, opacity: 0.85 }}>{String(p.title)}</span>}
      <span data-time-face style={{ fontSize: `${Number(p.size)}cqw`, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: String(p.accent), lineHeight: 1.1 }}>{text}</span>
    </div>
  );
}

/**
 * Count-up timer (OBS stopwatch / vMix timer pattern): since the show went
 * live or since the take started, 00:00 until then, held while the take is
 * paused. In the video editor it runs on the edit's own clock.
 */
function Timer({ p, at }: { p: Layer['props']; at?: number }) {
  const { now, given } = useShowTime(p, at);
  const from: TimerFrom = p.from === 'take' ? 'take' : 'live';
  const ms = given ? now : elapsedMs(clockOfProps(p), from, now);
  return <TimeFace p={p} text={clockFace(ms ?? 0, true)} />;
}

function ClockView({ p, at }: { p: Layer['props']; at?: number }) {
  const { now } = useShowTime(p, at);
  let text: string;
  try { text = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: Boolean(p.hour12), timeZone: String(p.tz) }).format(now); } catch { text = new Date(now).toLocaleTimeString(); }
  return <div className="grid h-full w-full place-items-center" style={{ color: String(p.color), fontSize: `${Number(p.size)}cqw`, fontWeight: 700, fontVariantNumeric: 'tabular-nums', ...box(String(p.background)) }}>{text}</div>;
}

// In and out animations (Show panel graphics included) are drawn by the layer's frame: components/stage/useLayerMotion.ts.
function LowerThird({ p }: { p: Layer['props'] }) {
  return (
    <div className="flex h-full w-full items-stretch overflow-hidden" style={{ ...box(String(p.background)), padding: 0 }}>
      <span style={{ width: '0.6cqw', background: String(p.accent) }} />
      <div className="flex min-w-0 flex-col justify-center" style={{ padding: '0.5cqw 1.2cqw', color: String(p.color) }}>
        <span className="truncate" style={{ fontSize: `${Number(p.size)}cqw`, fontWeight: 700, lineHeight: 1.15 }}>{String(p.title || 'Name')}</span>
        {p.subtitle && <span className="truncate" style={{ fontSize: `${Number(p.size) * 0.62}cqw`, opacity: 0.85 }}>{String(p.subtitle)}</span>}
      </div>
    </div>
  );
}

function Ticker({ p, id }: { p: Layer['props']; id: string }) {
  const name = `cue-ticker-${id.replace(/[^\w-]/g, '')}`;
  return (
    <div className="relative flex h-full w-full items-center overflow-hidden" style={{ background: String(p.background), color: String(p.color) }}>
      <style>{`@keyframes ${name}{from{transform:translateX(100cqw)}to{transform:translateX(-100%)}}`}</style>
      <span className="whitespace-nowrap" style={{ fontSize: `${Number(p.size)}cqw`, fontWeight: 600, animation: `${name} ${Number(p.speed)}s linear infinite` }}>{String(p.text || 'Your message scrolls here')}</span>
    </div>
  );
}

function Moment({ p }: { p: Layer['props'] }) {
  return (
    <div className="grid h-full w-full place-items-center">
      <span className="max-w-full text-center" style={{ fontSize: `${Number(p.size)}cqw`, fontWeight: 900, lineHeight: 1.05, letterSpacing: '-0.02em', textTransform: 'uppercase', color: String(p.accent), textShadow: '0 0.4cqw 0 #000, 0 0 2cqw rgba(0,0,0,0.6)' }}>{String(p.text)}</span>
    </div>
  );
}

function GoalBar({ p }: { p: Layer['props'] }) {
  const pct = Math.max(0, Math.min(100, (Number(p.current) / Math.max(1, Number(p.target))) * 100));
  return (
    <div className="flex h-full w-full flex-col justify-center" style={{ color: String(p.color), gap: '0.4cqw', ...box(String(p.background)) }}>
      <div className="flex items-baseline justify-between" style={{ fontSize: `${Number(p.size) * 0.6}cqw`, fontWeight: 600 }}>
        <span className="truncate">{String(p.title || 'Goal')}</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{Number(p.current)} / {Number(p.target)}</span>
      </div>
      <div className="w-full overflow-hidden" style={{ height: `${Number(p.size) * 0.45}cqw`, borderRadius: '99cqw', background: 'rgba(255,255,255,0.18)' }}>
        <div className="h-full" style={{ width: `${pct}%`, background: String(p.accent), borderRadius: '99cqw', transition: 'width 0.6s' }} />
      </div>
    </div>
  );
}

/**
 * `now`: the time the widgets read, in ms, instead of the wall clock (the video editor runs them on the edit's own time).
 * `title`: what a title template (the video editor's) needs from the stage: brand kit, canvas size, asset links.
 */
export function WidgetView({ layer, edit, now, title }: { layer: Layer; edit: boolean; now?: number; title?: { brand: Brand; canvas: { w: number; h: number }; asset: (src: string) => string } }) {
  const p = layer.props;
  const brand = title?.brand ?? DEFAULT_BRAND;
  switch (String(p.kind)) {
    // Show packs (lib/packs): art drawn by Cue's own code, and lower thirds and moments in the pack's style.
    case 'art': return <PackArt layer={layer} brand={brand} edit={edit} />;
    case 'title': return title ? <TitleView layer={layer} {...title} /> : null;
    case 'clock': return <ClockView p={p} at={now} />;
    case 'timer': return <Timer p={p} at={now} />;
    case 'lowerThird': return styledGraphic('lowerThird', layer, brand) ?? <LowerThird p={p} />;
    case 'ticker': return styledTicker(layer, brand) ?? <Ticker p={p} id={layer.id} />;
    case 'goal': return <GoalBar p={p} />;
    case 'moment': return styledGraphic('moment', layer, brand) ?? <Moment p={p} />;
    case 'poll': return <PollAirView p={p} />;
    case 'question': return <QuestionAirView p={p} />;
    case 'chat': return <ChatAirView p={p} />;
    // The studio whiteboard (components/stage/BoardView.tsx), from the board the renderer holds.
    case 'whiteboard': return <BoardWidget />;
    // Live code and 3D sources (lib/stage/liveSources.ts): the presenter's changes arrive in the layer's props.
    case 'code': return <CodeView layer={layer} edit={edit} />;
    case 'model': return <ModelView layer={layer} edit={edit} />;
    case 'social': return <SocialView p={p} brand={brand} edit={edit} epoch={typeof p.motionShownAt === 'number' ? p.motionShownAt : 0} />;
    // No margins or scrollbars: on a stream a scrollbar is just a grey bar (OBS hides them too).
    // On the pack origin, never as srcdoc on the app's own (components/stage/CustomFrame.tsx).
    case 'custom': return <CustomFrame html={String(p.html ?? '')} title={layer.name} edit={edit} />;
    default: return <Countdown p={p} edit={edit} at={now} />;
  }
}
