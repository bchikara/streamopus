import type { HealthSample, StreamFormat } from './types';

/**
 * A reading posted by the stream page (POST /api/livekit/egress/health):
 * numbers only, clamped to sensible ranges; anything else is refused. The
 * time is the server's, never the page's.
 */

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

export function parseRendererSample(body: unknown, now: number): { format: StreamFormat; sample: HealthSample } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const fps = num(b.fps, 0, 240);
  const kbps = num(b.kbps, 0, 1_000_000);
  const levelDb = num(b.levelDb, -100, 0);
  const dropped = num(b.dropped, 0, 100_000);
  if (fps === null || kbps === null || levelDb === null || dropped === null) return null;
  const format: StreamFormat = b.format === 'portrait' || b.format === 'square' ? b.format : 'landscape';
  return { format, sample: { at: now, fps: Math.round(fps * 10) / 10, kbps: Math.round(kbps), levelDb: Math.round(levelDb), dropped: Math.round(dropped) } };
}
