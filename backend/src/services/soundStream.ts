import { Request, Response } from 'express';
import { pipeline } from 'stream/promises';
import { SOUND_KEY_PREFIX, SOUND_MIME, type SoundFormat } from './soundFiles';
import { streamService } from './streamService';

/**
 * Plays one stored sound with byte ranges (seeking, looping). Callers decide
 * who may hear it first: the editor's owner-only preview, the webinar waiting
 * room's music for that host's registrants.
 */

export function byteRange(header: string | undefined, size: number): { start: number; end: number } | null | 'bad' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'bad';
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2]));
  return start <= end && start < size ? { start, end } : 'bad';
}

/** False when the file is missing in storage (the caller answers 404). */
export async function sendSound(req: Request, res: Response, s: { file: string; format: SoundFormat }): Promise<boolean> {
  const key = `${SOUND_KEY_PREFIX}${s.file}`;
  const info = await streamService.getR2FileInfo(key);
  if (!info.exists || info.size === 0) return false;
  const range = byteRange(req.headers.range, info.size);
  if (range === 'bad') { res.status(416).setHeader('Content-Range', `bytes */${info.size}`).end(); return true; }
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', SOUND_MIME[s.format]);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (range) { res.status(206).setHeader('Content-Range', `bytes ${range.start}-${range.end}/${info.size}`); }
  res.setHeader('Content-Length', range ? range.end - range.start + 1 : info.size);
  const body = await streamService.createR2ReadStream(key, range?.start, range?.end);
  await pipeline(body, res).catch(() => undefined);
  return true;
}
