import { sparkPath } from '@/lib/studio/streamHealth';

/**
 * A plain inline SVG sparkline for the Health panel: one black line over the
 * last five minutes, no axes (OBS's stats dock and Restream's health graph
 * show a trend, not exact history). The current value sits beside it in text.
 */

const W = 160;
const H = 28;
export const WINDOW_MS = 5 * 60_000;

export function Sparkline({ label, value, points, now, range, tone = 'ok' }: {
  label: string;
  value: string;
  points: ReadonlyArray<{ at: number; v: number }>;
  now: number;
  range?: { min: number; max: number };
  tone?: 'ok' | 'warn';
}) {
  const d = sparkPath(points, now, WINDOW_MS, W, H, range);
  return (
    <div className="flex items-center gap-3">
      <div className="w-[92px] shrink-0">
        <p className="text-[12px] text-[#4A4E55]">{label}</p>
        <p className="font-tape-display text-[17px] tabular-nums">{value}</p>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-7 min-w-0 flex-1" role="img" aria-label={`${label}, last 5 minutes`}>
        <line x1="0" y1={H - 0.5} x2={W} y2={H - 0.5} stroke="#E3E5E8" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {d && <path d={d} fill="none" stroke={tone === 'warn' ? '#B7791F' : '#000'} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
      </svg>
    </div>
  );
}
