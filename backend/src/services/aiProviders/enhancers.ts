import fs from 'fs';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import type { ReadableStream as WebReadableStream } from 'stream/web';
import { ensureOk, isRecord, num, readJson, str } from './shared';
import { ProviderError, type EnhanceFileRequest, type Enhancer, type Fetcher, type Sleeper } from './types';

/**
 * Audio enhance providers. `local` runs in this server (services/audioEnhance/local.ts,
 * ffmpeg: RNNoise, echo reduction, voice EQ, gentle compression, loudness), so here it
 * is only named. `auphonic` is the hosted option (auphonic.com, REST over fetch):
 * create a production with the loudness target, upload the mixed take, start it,
 * poll until done, download the FLAC, then delete the production so the sound is
 * not left on their servers. Never run against the real API from here (no key);
 * checked with a stubbed fetch (__checks__/ai-enhance.check.ts).
 */

export const AUPHONIC_BASE = 'https://auphonic.com/api';
/** Auphonic production states (their API docs): 3 done; 2, 9 and 11 stop for good. */
const DONE = 3;
const FAILED = new Set([2, 9, 11]);
const POLL_MS = 5000;
/** An hour of sound takes Auphonic a few minutes; past this the job gives up. */
const MAX_WAIT_MS = 60 * 60_000;

export interface EnhancerDeps {
  fetch: Fetcher;
  sleep: Sleeper;
  /** The file as a Blob for the upload, read from disk as it is sent. */
  openBlob: (file: string) => Promise<Blob>;
  /** Writes a download to disk. */
  saveBody: (res: Response, outPath: string) => Promise<void>;
}

export const defaultOpenBlob = (file: string): Promise<Blob> => fs.openAsBlob(file);
export async function defaultSaveBody(res: Response, outPath: string): Promise<void> {
  if (!res.body) throw new Error('empty download');
  await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream), fs.createWriteStream(outPath));
}

export const localEnhancer = (): Enhancer => ({ id: 'local', label: 'Cue audio enhance (ffmpeg on this server)', hosted: false });

function uuidOf(body: unknown): string {
  const data = isRecord(body) && isRecord(body.data) ? body.data : null;
  const uuid = data ? str(data.uuid) : undefined;
  if (!uuid) throw new ProviderError('auphonic', undefined, 'no production id in the answer');
  return uuid;
}

/** The production body: Auphonic's own leveler, noise and hum reduction, filtering and loudness, one FLAC out. */
export function auphonicProduction(targetLufs: number, truePeakDb: number): Record<string, unknown> {
  return {
    metadata: { title: 'Cue audio enhance' },
    output_files: [{ format: 'flac' }],
    algorithms: { filtering: true, leveler: true, denoise: true, normloudness: true, loudnesstarget: targetLufs, maxpeak: truePeakDb },
  };
}

async function waitDone(base: string, auth: Record<string, string>, uuid: string, req: EnhanceFileRequest, deps: EnhancerDeps): Promise<string> {
  const started = Date.now();
  while (Date.now() - started < MAX_WAIT_MS) {
    if (req.signal.aborted) throw new Error('stopped');
    const body = await readJson('auphonic', await deps.fetch(`${base}/production/${uuid}.json`, { headers: auth, signal: req.signal }));
    const data = isRecord(body) && isRecord(body.data) ? body.data : {};
    const status = num(data.status);
    if (status === DONE) {
      const files = Array.isArray(data.output_files) ? data.output_files : [];
      const url = files.map((f) => (isRecord(f) ? str(f.download_url) : undefined)).find(Boolean);
      if (!url) throw new ProviderError('auphonic', undefined, 'finished without a file');
      return url;
    }
    if (status !== undefined && FAILED.has(status)) throw new ProviderError('auphonic', undefined, str(data.error_message) || str(data.status_string) || 'production failed');
    req.onProgress?.(0.3 + 0.5 * Math.min(1, (Date.now() - started) / (10 * 60_000)));
    await deps.sleep(POLL_MS);
  }
  throw new ProviderError('auphonic', undefined, 'took too long');
}

export function auphonicEnhancer(apiKey: string, deps: EnhancerDeps, base = AUPHONIC_BASE): Enhancer {
  const auth = { Authorization: `Bearer ${apiKey}` };
  return {
    id: 'auphonic', label: 'Auphonic', hosted: true,
    async enhanceFile(req) {
      const created = await readJson('auphonic', await deps.fetch(`${base}/productions.json`, {
        method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(auphonicProduction(req.targetLufs, req.truePeakDb)), signal: req.signal,
      }));
      const uuid = uuidOf(created);
      try {
        const form = new FormData();
        form.append('input_file', await deps.openBlob(req.file), 'take.flac');
        await ensureOk('auphonic', await deps.fetch(`${base}/production/${uuid}/upload.json`, { method: 'POST', headers: auth, body: form, signal: req.signal }));
        req.onProgress?.(0.2);
        await ensureOk('auphonic', await deps.fetch(`${base}/production/${uuid}/start.json`, { method: 'POST', headers: auth, signal: req.signal }));
        const url = await waitDone(base, auth, uuid, req, deps);
        const file = await ensureOk('auphonic', await deps.fetch(url, { headers: auth, signal: req.signal }));
        await deps.saveBody(file, req.outPath);
        req.onProgress?.(1);
      } finally {
        // Their copy of the take is removed whatever happened (DATA_RETENTION.md: hosted enhance keeps nothing).
        await deps.fetch(`${base}/production/${uuid}.json`, { method: 'DELETE', headers: auth }).catch(() => undefined);
      }
    },
  };
}
