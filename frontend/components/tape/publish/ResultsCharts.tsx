'use client';

import { useEffect, useRef, useState } from 'react';
import { compact, niceTicks, shortDay } from '@/lib/social/insightsFormat';

/**
 * The results charts, inline SVG. Plausible's calm line chart: one y axis,
 * thin 2px lines, faint grid, a crosshair with one tooltip for every series
 * on hover, names written at the end of each line (and a legend), no dots on
 * every point. Days without a reading are gaps, not zeros. Platform colours
 * are categorical slots (YouTube blue, TikTok aqua, then magenta, violet,
 * amber, graphite); every line but YouTube's also has its own dash so colour
 * is never the only cue, and every chart has a table view next to it.
 */

export const SERIES_COLOR: Record<string, string> = { youtube: '#257de0', tiktok: '#00b894', instagram: '#d6457b', facebook: '#7b61d9', linkedin: '#c97a12', x: '#4a4e55' };
export const SERIES_DASH: Record<string, string | undefined> = { youtube: undefined, tiktok: '6 4', instagram: '2 3', facebook: '10 4', linkedin: '6 2 2 2', x: '1 3' };

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export interface LineSeries { id: string; label: string; points: Array<{ x: string; y: number | null }> }

const PAD = { l: 44, r: 84, t: 12, b: 26 };

/** Lines over days, one y axis. `format` writes values in the tooltip and axis. */
export function LineChart({ series, height = 220, format = compact, label }: { series: LineSeries[]; height?: number; format?: (n: number) => string; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const days = series[0]?.points.map((p) => p.x) ?? [];
  const max = Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.y ?? 0)));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const iw = width - PAD.l - PAD.r;
  const ih = height - PAD.t - PAD.b;
  const x = (i: number) => PAD.l + (days.length <= 1 ? iw / 2 : (i / (days.length - 1)) * iw);
  const y = (v: number) => PAD.t + ih - (v / top) * ih;
  const path = (s: LineSeries) => s.points.map((p, i) => (p.y === null ? '' : `${i === 0 || s.points[i - 1].y === null ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`)).join('');
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor(iw / 70))));
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (days.length - 1));
    setHover(Math.max(0, Math.min(days.length - 1, i)));
  };
  return (
    <div ref={ref} className="relative w-full">
      <svg width={width} height={height} role="img" aria-label={label} className="block overflow-visible">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={PAD.l + iw} y1={y(t)} y2={y(t)} stroke="#E3E5E8" strokeWidth={1} />
            <text x={PAD.l - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={12} fill="#6B6F76">{format(t)}</text>
          </g>
        ))}
        {days.map((d, i) => (i % every === 0 ? <text key={d} x={x(i)} y={height - 6} textAnchor="middle" fontSize={12} fill="#6B6F76">{shortDay(d)}</text> : null))}
        {series.map((s) => <path key={s.id} d={path(s)} fill="none" stroke={SERIES_COLOR[s.id] ?? '#000'} strokeWidth={2} strokeDasharray={SERIES_DASH[s.id]} strokeLinejoin="round" strokeLinecap="round" />)}
        {series.map((s) => {
          const last = [...s.points.keys()].reverse().find((i) => s.points[i].y !== null);
          return last === undefined ? null : <text key={`${s.id}-l`} x={x(last) + 8} y={y(s.points[last].y as number)} dy="0.32em" fontSize={13} fontWeight={600} fill="#2B2E33">{s.label}</text>;
        })}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} stroke="#000" strokeWidth={1} strokeDasharray="2 3" />}
        {hover !== null && series.map((s) => (s.points[hover]?.y === null || s.points[hover] === undefined ? null
          : <circle key={`${s.id}-h`} cx={x(hover)} cy={y(s.points[hover].y as number)} r={4.5} fill={SERIES_COLOR[s.id]} stroke="#fff" strokeWidth={2} />))}
        <rect x={PAD.l} y={PAD.t} width={Math.max(1, iw)} height={ih} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      {hover !== null && days[hover] && (
        <div role="status" className="pointer-events-none absolute top-0 z-10 rounded-[12px] border-[1.5px] border-black bg-white px-3 py-2 text-[13px] shadow-[0_3px_0_0_#000]"
          style={{ left: Math.min(width - 170, Math.max(0, x(hover) + 10)) }}>
          <div className="font-semibold">{shortDay(days[hover])}</div>
          {series.map((s) => (
            <div key={s.id} className="flex items-center gap-2 text-[#2B2E33]">
              <span aria-hidden className="inline-block h-0.5 w-3" style={{ background: SERIES_COLOR[s.id] }} />
              {s.label}: {s.points[hover]?.y === null || s.points[hover] === undefined ? 'no reading' : format(s.points[hover].y as number)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Legend for two or more series: a short line sample (dashed when the line is) and the name. */
export function Legend({ ids, names }: { ids: string[]; names: Record<string, string> }) {
  if (ids.length < 2) return null;
  return (
    <ul className="flex flex-wrap gap-4 text-[13px] text-[#2B2E33]" aria-label="Legend">
      {ids.map((id) => (
        <li key={id} className="flex items-center gap-2">
          <svg width={22} height={6} aria-hidden><line x1={1} x2={21} y1={3} y2={3} stroke={SERIES_COLOR[id]} strokeWidth={2} strokeDasharray={SERIES_DASH[id] ? '4 3' : undefined} /></svg>
          {names[id] ?? id}
        </li>
      ))}
    </ul>
  );
}

export interface ScatterPoint { id: string; x: number; y: number; title: string }

/**
 * Moment score (0-100) against views a week in, on a log scale so one hit
 * does not flatten the rest. One colour per chart (one platform each).
 */
export function ScoreScatter({ points, color, label, onPick }: { points: ScatterPoint[]; color: string; label: string; onPick?: (id: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<ScatterPoint | null>(null);
  const height = 220;
  const P = { l: 52, r: 16, t: 12, b: 34 };
  const iw = width - P.l - P.r;
  const ih = height - P.t - P.b;
  const maxLog = Math.max(1, Math.ceil(Math.log10(Math.max(10, ...points.map((p) => p.y + 1)))));
  const x = (v: number) => P.l + (v / 100) * iw;
  const y = (v: number) => P.t + ih - (Math.log10(v + 1) / maxLog) * ih;
  const yTicks = Array.from({ length: maxLog + 1 }, (_, i) => 10 ** i - 1).map((v) => (v === 0 ? 0 : v + 1));
  return (
    <div ref={ref} className="relative w-full">
      <svg width={width} height={height} role="img" aria-label={label} className="block overflow-visible">
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={P.l} x2={P.l + iw} y1={y(t)} y2={y(t)} stroke="#E3E5E8" />
            <text x={P.l - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={12} fill="#6B6F76">{compact(t)}</text>
          </g>
        ))}
        {[0, 25, 50, 75, 100].map((t) => <text key={t} x={x(t)} y={height - 14} textAnchor="middle" fontSize={12} fill="#6B6F76">{t}</text>)}
        <text x={P.l + iw / 2} y={height} textAnchor="middle" fontSize={12} fill="#4A4E55">Moment score</text>
        {points.map((p) => (
          <circle key={p.id} cx={x(p.x)} cy={y(p.y)} r={hover?.id === p.id ? 7 : 5} fill={color} stroke="#fff" strokeWidth={2}
            tabIndex={0} role="button" aria-label={`${p.title}: score ${p.x}, ${compact(p.y)} views a week in`} className="cursor-pointer outline-none focus-visible:stroke-black"
            onPointerEnter={() => setHover(p)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(p)} onBlur={() => setHover(null)}
            onClick={() => onPick?.(p.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick?.(p.id); } }} />
        ))}
      </svg>
      {hover && (
        <div role="status" className="pointer-events-none absolute z-10 max-w-[240px] rounded-[12px] border-[1.5px] border-black bg-white px-3 py-2 text-[13px] shadow-[0_3px_0_0_#000]"
          style={{ left: Math.min(width - 240, Math.max(0, x(hover.x) + 12)), top: Math.max(0, y(hover.y) - 20) }}>
          <div className="truncate font-semibold">{hover.title}</div>
          <div className="text-[#2B2E33]">Score {hover.x} · {compact(hover.y)} views a week in</div>
        </div>
      )}
    </div>
  );
}
