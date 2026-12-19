import { spawn } from 'child_process';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import type { MediaProbe } from './probe';
import { ffArgs } from '../../utils/ffmpegInput';
import { colourArgs, colourFilter, colourMovflags } from './colourTags';

/**
 * The browser copy of an uploaded file: H.264/AAC MP4 at most 720p on its
 * short side, a keyframe every second, index first, picture already upright
 * (ffmpeg applies the phone's rotation while decoding and the copy carries
 * none). Audio files get an AAC .m4a. Timing is kept: the copy starts and
 * ends where the original does, so edits made on it line up with the export.
 */

export const PROXY_SHORT_SIDE = 720;

/** Even dimensions, never upscaled, short side at most 720. */
const SCALE = `scale=w='if(gte(iw,ih),-2,trunc(min(${PROXY_SHORT_SIDE},iw)/2)*2)':h='if(gte(iw,ih),trunc(min(${PROXY_SHORT_SIDE},ih)/2)*2,-2)'`;

export function proxyArgs(input: string, output: string, probe: MediaProbe, remux = false): string[] {
  const head = ['-hide_banner', '-nostats', '-y', '-i', input];
  const tail = ['-movflags', '+faststart', '-progress', 'pipe:1', output];
  const tagged = ['-movflags', colourMovflags(probe.colour), '-progress', 'pipe:1', output];
  // Same streams, index moved to the front; the rotation stays as metadata, which browsers apply.
  if (remux) return [...head, ...(probe.kind === 'audio' ? ['-map', '0:a:0', '-vn'] : ['-map', '0:v:0', '-map', '0:a:0?']), '-c', 'copy', ...tail];
  if (probe.kind === 'audio') {
    return [...head, '-map', '0:a:0', '-vn', '-c:a', 'aac', '-b:a', '192k', ...tail];
  }
  // The copy keeps the original's colour tags, completed (colourTags.ts): a Chrome WebM names only its BT.601 matrix.
  const tag = colourFilter(probe.colour);
  const filters = [SCALE, ...((probe.fps ?? 0) > 60 ? ['fps=60'] : []), 'format=yuv420p', ...(tag ? [tag] : [])];
  return [
    ...head,
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', filters.join(','),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-profile:v', 'high',
    '-force_key_frames', 'expr:gte(t,n_forced*1)', ...colourArgs(probe.colour),
    '-metadata:s:v:0', 'rotate=0',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
    ...tagged,
  ];
}

export const proxyPath = (probe: MediaProbe): string => path.join(os.tmpdir(), `cue-proxy-${randomUUID()}.${probe.kind === 'audio' ? 'm4a' : 'mp4'}`);

/** Runs ffmpeg; `onProgress` gets 0..100 from its progress output. Rejects with ffmpeg's last words on failure. */
export function makeProxy(input: string, output: string, probe: MediaProbe, onProgress: (pct: number) => void, remux = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ffArgs('ffmpeg', proxyArgs(input, output, probe, remux)), { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    const total = probe.duration > 0 ? probe.duration : 0;
    child.stdout.on('data', (d: Buffer) => {
      const m = /out_time_us=(\d+)/.exec(d.toString());
      if (m && total) onProgress(Math.min(99, Math.round((Number(m[1]) / 1e6 / total) * 100)));
    });
    child.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000); });
    child.on('error', (e) => reject(e));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${err.split('\n').slice(-4).join(' ')}`))));
  });
}
