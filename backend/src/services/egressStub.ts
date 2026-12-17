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
 */

const EGRESS = { starting: 0, active: 1, complete: 3 } as const;
const STREAM = { active: 0, finished: 1, failed: 2 } as const;
const SETTLE_MS = 1500;

interface FakeStream { url: string; child: ChildProcess | null; status: number; error: string; startedAt: number; retries: number; lastRetryAt: number; stopping: boolean }
interface FakeEgress { egressId: string; roomName: string; layout: string; status: number; startedAt: number; streams: FakeStream[] }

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
    egressId: e.egressId, roomName: e.roomName, status: e.status, error: '', startedAt: ns(e.startedAt),
    request: { case: 'roomComposite' as const, value: { layout: e.layout } },
    streamResults: e.streams.map((s) => ({ url: s.url, status: s.status, error: s.error, startedAt: s.startedAt ? ns(s.startedAt) : BigInt(0), retries: s.retries, lastRetryAt: s.lastRetryAt ? ns(s.lastRetryAt) : BigInt(0) })),
  };
}

export class FakeEgressClient {
  async startRoomCompositeEgress(roomName: string, output: { urls?: string[] }, opts: { layout?: string } = {}) {
    const e: FakeEgress = { egressId: `EG_stub_${crypto.randomBytes(6).toString('hex')}`, roomName, layout: opts.layout ?? 'stage', status: EGRESS.active, startedAt: Date.now(), streams: (output.urls ?? []).map(push) };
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
    e.status = EGRESS.complete;
    e.streams.forEach((s) => { s.stopping = true; s.child?.kill('SIGKILL'); if (s.status === STREAM.active) s.status = STREAM.finished; });
    return infoOf(e);
  }
}

export const egressStubOn = (): boolean => env.EGRESS_STUB;
let fake: FakeEgressClient | null = null;
export const fakeEgress = (): FakeEgressClient => (fake ??= new FakeEgressClient());
