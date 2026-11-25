import { peakBetween, tickStep, timecode } from '@/lib/edit/timeline';
import { isGap, SOURCE_STRIDE } from '@/lib/edit/doc';
import { hasSound, sourceAt, speedOf } from '@/lib/edit/clipTime';
import { GRIP_H, PAD_X, RULER_H, TRACK_TOP, type Block } from './geometry';
import type { Wave } from './usePeaks';

/**
 * Paints the ruler and the waveforms onto one canvas the size of the visible
 * part of the timeline. Only what is in view is drawn (a bar every two
 * pixels), so the cost is the same for a two-minute take and a two-hour one.
 */

/** One person's row. `wave`: their sound in the edit's own take; `waves`: in each added source, by its place on the source axis (lib/edit/doc.ts SOURCE_STRIDE). */
export interface Lane { wave: Wave | null; waves?: ReadonlyMap<number, Wave | null>; muted: boolean }
export interface Scene { width: number; height: number; scrollLeft: number; pps: number; total: number; blocks: Block[]; lanes: Lane[]; laneH: number; /** A clip being dragged to a new place: drawn last, moved by `dx`, over the others. */ lifted?: { id: string; dx: number } }

const INK = '#2B2E33';
const QUIET = '#B9BDC3';
const BAR_PX = 2;
/** Small ticks between two labels, by label step in seconds (5 where not listed). */
const PARTS: Record<number, number> = { 0.1: 1, 2: 4, 15: 3, 30: 3, 60: 4, 120: 4, 1800: 3, 3600: 4 };

function drawRuler(ctx: CanvasRenderingContext2D, s: Scene): void {
  const step = tickStep(s.pps);
  const minor = step / (PARTS[step] ?? 5);
  const first = Math.max(0, Math.floor((s.scrollLeft - PAD_X) / s.pps / minor) * minor);
  const last = Math.min(s.total, (s.scrollLeft + s.width - PAD_X) / s.pps);
  ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#6B6F76';
  ctx.strokeStyle = '#B9BDC3';
  ctx.beginPath();
  for (let i = Math.round(first / minor); i * minor <= last + 1e-6; i++) {
    const t = i * minor;
    const x = Math.round(PAD_X + t * s.pps - s.scrollLeft) + 0.5;
    const major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
    ctx.moveTo(x, major ? RULER_H - 12 : RULER_H - 5);
    ctx.lineTo(x, RULER_H);
    if (major) ctx.fillText(timecode(t, step < 1), x + 4, 4);
  }
  ctx.stroke();
}

function drawLane(ctx: CanvasRenderingContext2D, s: Scene, lane: Lane, top: number, from: number, to: number, block: Block): void {
  const mid = top + s.laneH / 2;
  const room = s.laneH - 6;
  ctx.fillStyle = lane.muted ? QUIET : INK;
  // The clip's own source: its files are read at the time inside that source.
  const offset = Math.floor((block.span.clip.start + 0.0005) / SOURCE_STRIDE) * SOURCE_STRIDE;
  const wave = offset ? lane.waves?.get(offset) ?? null : lane.wave;
  // Reversed clips and freeze frames are silent: a flat line.
  if (!wave || wave.peaks.length === 0 || !hasSound(block.span.clip)) { if (!hasSound(block.span.clip)) ctx.fillStyle = QUIET; ctx.fillRect(from, Math.round(mid), Math.max(0, to - from), 1); return; }
  const { peaks, per, top: loudest } = wave;
  // A clip at another speed covers that much more (or less) of its sound per bar.
  const secPerBar = (BAR_PX / s.pps) * speedOf(block.span.clip);
  for (let x = from; x < to; x += BAR_PX) {
    const source = sourceAt(block.span.clip, (x + s.scrollLeft - block.x) / s.pps) - offset;
    const h = Math.max(1, (peakBetween(peaks, per, source, source + secPerBar) / loudest) * room);
    ctx.fillRect(x, mid - h / 2, BAR_PX - 0.5, h);
  }
}

function drawBlock(ctx: CanvasRenderingContext2D, s: Scene, block: Block, cover: boolean): void {
  const left = block.x - s.scrollLeft;
  // A gap is drawn empty (Clips.tsx GapBlock): nothing plays there.
  if (left > s.width || left + block.w < 0 || isGap(block.span.clip)) return;
  // Whole bars from the clip's own start, so they do not shimmer as the view scrolls.
  const inner = left + 2;
  const from = inner + Math.ceil(Math.max(0, -inner) / BAR_PX) * BAR_PX;
  const to = Math.min(s.width, left + block.w - 2);
  const top = TRACK_TOP + GRIP_H;
  if (cover) { ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fillRect(Math.max(0, inner), top, Math.max(0, to - Math.max(0, inner)), s.lanes.length * s.laneH - 2); }
  s.lanes.forEach((lane, i) => drawLane(ctx, s, lane, top + i * s.laneH, from, to, block));
}

export function drawTimeline(ctx: CanvasRenderingContext2D, s: Scene): void {
  ctx.clearRect(0, 0, s.width, s.height);
  drawRuler(ctx, s);
  for (const block of s.blocks) if (block.span.clip.id !== s.lifted?.id) drawBlock(ctx, s, block, false);
  const lifted = s.lifted && s.blocks.find((b) => b.span.clip.id === s.lifted?.id);
  if (lifted && s.lifted) drawBlock(ctx, s, { ...lifted, x: lifted.x + s.lifted.dx }, true);
}
