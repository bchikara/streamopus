import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import { env } from '../config/env';
import { logger } from '../utils/logger';

/**
 * Test only (`EGRESS_STUB`, never in production): a stand-in for LiveKit
 * Egress for the stream paths (start, list, update, stop), for machines
 * without an egress worker. Each push address gets a real RTMP push of a test
 * picture and tone from ffmpeg, so whatever receives it (a local MediaMTX, the
 * stream delay relay) works for real; a push that cannot connect is reported
 * failed with ffmpeg's reason, as LiveKit reports one. Answers have the shape
 * of the SDK's EgressInfo for the fields Cue reads.
 *
 * A file output (the program and meeting recordings, `EncodedFileOutput`)
 * is written at stop: the egress reads "ending" while `fileWriter` stores a
 * short test video at its key (ffmpeg, then storage), then "complete" with
 * the file's size and length, or "failed" with the reason, as LiveKit does.
 * Checks replace `fileWriter` to stay off storage.
 */

const EGRESS = { starting: 0, active: 1, ending: 2, complete: 3, failed: 4 } as const;
const FILE_SECONDS = 3;
const STREAM = { active: 0, finished: 1, failed: 2 } as const;
const SETTLE_MS = 1500;

interface FakeStream { url: string; child: ChildProcess | null; status: number; error: string; startedAt: number; retries: number; lastRetryAt: number; stopping: boolean }
interface FakeFile { key: string; size?: number; durationMs?: number }
interface FakeEgress { egressId: string; roomName: string; layout: string; status: number; error: string; startedAt: number; streams: FakeStream[]; file?: FakeFile }
export type StubFileWriter = (key: string) => Promise<{ size: number; durationMs: number }>;

const egresses = new Map<string, FakeEgress>();
const ns = (ms: number): bigint => BigInt(ms) * BigInt(1_000_000);

function push(url: string): FakeStream {
  const s: FakeStream = { url, child: null, status: STREAM.active, error: '', startedAt: 0, retries: 0, lastRetryAt: 0, stopping: false };
  const child = spawn(env.STREAM_DELAY_FFMPEG || 'ffmpeg', [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-re',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-f', 'flv', url,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let last = '';
  child.stderr?.on('data', (b: Buffer) => { last = b.toString().trim().split('\n').pop() ?? last; });
  const settle = setTimeout(() => { if (s.child) s.startedAt = Date.now(); }, SETTLE_MS);
  child.on('close', (code) => {
    clearTimeout(settle);
    s.child = null;
    if (s.stopping) { s.status = STREAM.finished; return; }
    s.status = code === 0 ? STREAM.finished : STREAM.failed;
    s.error = /refused|resolve|timed out|Connection|I\/O/i.test(last) ? `connection refused: ${last.slice(0, 120)}` : last.slice(0, 160) || 'stream ended';
  });
  s.child = child;
  return s;
}

function infoOf(e: FakeEgress) {
  return {
    egressId: e.egressId, roomName: e.roomName, status: e.status, error: e.error, startedAt: ns(e.startedAt),
    fileResults: e.file?.size !== undefined ? [{ filename: e.file.key, size: BigInt(e.file.size), duration: ns(e.file.durationMs ?? 0) }] : [],
    request: { case: 'roomComposite' as const, value: { layout: e.layout } },
    streamResults: e.streams.map((s) => ({ url: s.url, status: s.status, error: s.error, startedAt: s.startedAt ? ns(s.startedAt) : BigInt(0), retries: s.retries, lastRetryAt: s.lastRetryAt ? ns(s.lastRetryAt) : BigInt(0) })),
  };
}

/** A short test picture and tone as an MP4, stored at the key. */
async function writeTestFile(key: string): Promise<{ size: number; durationMs: number }> {
  const [{ default: os }, { default: path }, { promises: fs }, { putFile }] = await Promise.all([import('node:os'), import('node:path'), import('node:fs'), import('./r2Service')]);
  const out = path.join(os.tmpdir(), `cue-egress-stub-${crypto.randomBytes(6).toString('hex')}.mp4`);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(env.STREAM_DELAY_FFMPEG || 'ffmpeg', [
        '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=30:duration=${FILE_SECONDS}`, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${FILE_SECONDS}`,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', out,
      ], { stdio: 'ignore' });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
    });
    const { size } = await fs.stat(out);
    await putFile(key, out, 'video/mp4');
    return { size, durationMs: FILE_SECONDS * 1000 };
  } finally {
    await fs.unlink(out).catch(() => undefined);
  }
}

const fileKeyOf = (output: unknown): string | null => {
  const key = (output as { filepath?: unknown } | null)?.filepath;
  return typeof key === 'string' && key ? key : null;
};

export class FakeEgressClient {
  /** Writes a file output's video at stop; replaceable in checks. */
  fileWriter: StubFileWriter = writeTestFile;

  async startRoomCompositeEgress(roomName: string, output: { urls?: string[]; filepath?: string }, opts: { layout?: string } = {}) {
    const key = fileKeyOf(output);
    const e: FakeEgress = { egressId: `EG_stub_${crypto.randomBytes(6).toString('hex')}`, roomName, layout: opts.layout ?? 'stage', status: EGRESS.active, error: '', startedAt: Date.now(), streams: (output.urls ?? []).map(push), ...(key ? { file: { key } } : {}) };
    egresses.set(e.egressId, e);
    logger.info('Egress stub started', { egressId: e.egressId, outputs: e.streams.length });
    return infoOf(e);
  }

  async listEgress(q: { roomName?: string; egressId?: string; active?: boolean } = {}) {
    return [...egresses.values()]
      .filter((e) => (!q.roomName || e.roomName === q.roomName) && (!q.egressId || e.egressId === q.egressId) && (!q.active || e.status <= EGRESS.active))
      .map(infoOf);
  }

  async updateStream(egressId: string, add: string[] = [], remove: string[] = []) {
    const e = egresses.get(egressId);
    if (!e || e.status !== EGRESS.active) throw Object.assign(new Error('egress not active'), { status: 412 });
    for (const url of remove) {
      e.streams.filter((s) => s.url === url && s.status === STREAM.active).forEach((s) => { s.stopping = true; s.child?.kill('SIGKILL'); s.status = STREAM.finished; });
    }
    e.streams.push(...add.map(push));
    return infoOf(e);
  }

  async stopEgress(egressId: string) {
    const e = egresses.get(egressId);
    if (!e) throw Object.assign(new Error('egress not found'), { status: 404 });
    // Stopping again changes nothing (a file still being written keeps going).
    if (e.status !== EGRESS.active) return infoOf(e);
    e.streams.forEach((s) => { s.stopping = true; s.child?.kill('SIGKILL'); if (s.status === STREAM.active) s.status = STREAM.finished; });
    if (!e.file) { e.status = EGRESS.complete; return infoOf(e); }
    e.status = EGRESS.ending;
    const file = e.file;
    void this.fileWriter(file.key).then(
      (r) => { file.size = r.size; file.durationMs = r.durationMs; e.status = EGRESS.complete; },
      (error: unknown) => { e.status = EGRESS.failed; e.error = `file not written: ${(error as Error).message}`.slice(0, 160); logger.warn('Egress stub file failed', { egressId, error: e.error }); },
    );
    return infoOf(e);
  }
}

export const egressStubOn = (): boolean => env.EGRESS_STUB;
let fake: FakeEgressClient | null = null;
export const fakeEgress = (): FakeEgressClient => (fake ??= new FakeEgressClient());
