import fs from 'fs';
import { spawn } from 'child_process';
import { SYNC_RATE, type SoundReader } from './syncMath';
import { ffArgs } from '../../utils/ffmpegInput';

/**
 * A file's sound for syncing: decoded once by ffmpeg to 16 kHz mono 16-bit on
 * disk (115 MB an hour), then read window by window, so a long recording never
 * sits in memory and every window starts at an exact sample (seeking inside
 * a compressed file is not sample-exact).
 */

const DECODE_TIMEOUT_MS = 60 * 60 * 1000;

/** `maxSec`: decode only the first that many seconds (the editor's Sync by sound, services/multitrack/angleSync.ts). */
export function decodeForSync(input: string, outRaw: string, maxSec?: number, timeoutMs = DECODE_TIMEOUT_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', ffArgs('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...(input.startsWith('http') ? ['-rw_timeout', '30000000'] : []), '-i', input, ...(maxSec ? ['-t', String(maxSec)] : []), '-vn', '-map', '0:a:0', '-ac', '1', '-ar', String(SYNC_RATE), '-f', 's16le', outRaw]), { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => ff.kill('SIGKILL'), timeoutMs);
    ff.stderr.on('data', (d: Buffer) => { if (err.length < 4000) err += d.toString(); });
    ff.on('error', (e) => { clearTimeout(timer); reject(e); });
    ff.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`decode failed: ${err.trim().slice(0, 300)}`)); });
  });
}

/** Reads the decoded file; `close()` releases it. */
export function rawReader(rawPath: string): SoundReader & { close(): void } {
  const fd = fs.openSync(rawPath, 'r');
  const length = Math.floor(fs.fstatSync(fd).size / 2);
  return {
    rate: SYNC_RATE, length,
    read(start: number, n: number): Float32Array {
      const out = new Float32Array(n);
      const from = Math.max(0, start);
      const to = Math.min(length, start + n);
      if (to <= from) return out;
      const buf = Buffer.alloc((to - from) * 2);
      fs.readSync(fd, buf, 0, buf.length, from * 2);
      for (let i = 0; i < to - from; i++) out[from - start + i] = buf.readInt16LE(i * 2) / 32768;
      return out;
    },
    close() { fs.closeSync(fd); },
  };
}
