import path from 'node:path';
import type { PinResult } from './target';
import { bufferArgs, bufferRetryMs, parsePlaylist, sendArgs, type SendTarget, SOURCE_WAIT_AGAIN_MS, SOURCE_WAIT_FIRST_MS, startIndex } from '../../utils/streamDelay';
import { exhausted, NEW_RETRY, onFailed, onLive, onManualRetry, onTried, retryDue, type RetryState } from '../../utils/streamHealth/retry';
import { nextAddress, type BackupMode } from '../../utils/streamHealth/backup';

/**
 * One delayed destination (utils/streamDelay.ts has the mechanism): a buffer
 * stage that copies the stream from Cue's media server into numbered pieces
 * on disk, and a send stage that plays them out to the platform the delay
 * behind. `step(now)` is called every second by the registry; everything it
 * needs from the machine (ffmpeg, files, the clock) comes in `RelayDeps`, so
 * checks drive it with fakes.
 *
 * - The buffer stage is started again when it ends (the egress reconnecting
 *   to the media server, or not there yet), each time into a new piece
 *   ("generation"); after 90 s without the stream at first, or 30 s once it
 *   had it, the source is gone and the relay plays out what it holds.
 * - The send stage ending cleanly means it reached the end of a piece: it
 *   goes on with the next one, so the delay stays the same. Ending with an
 *   error means the platform dropped it: tried again with the stream health
 *   backoff (5, 10, 20, 40, 60, 60 s), alternating the main and backup server
 *   when the destination fails over.
 * - Stop (the host stopped the stream): the buffer stage ends, the send stage
 *   plays out the last seconds and the relay is done.
 */

export interface RelayChild { kill(): void }
export interface RelayDeps {
  spawn(args: string[], onExit: (code: number | null) => void): RelayChild;
  readText(file: string): Promise<string | null>;
  removeDir(dir: string): Promise<void>;
  makeDir(dir: string): Promise<void>;
  /** Ends a playlist the buffer stage left open (it was killed): adds #EXT-X-ENDLIST if missing. */
  closePlaylist(file: string): Promise<void>;
  /**
   * Resolves a platform address once and checks it (services/streamDelay/target.ts): the pinned
   * target ffmpeg gets, or a plain reason it is refused. Never lets ffmpeg look a name up.
   */
  pin(url: string): Promise<PinResult>;
  now(): number;
}

export interface RelaySpec {
  id: string;
  /** Where the relay reads the stream from Cue's media server (with the read login). Never logged. */
  pullUrl: string;
  /** The platform's push address (main server + key). Never logged. */
  target: string;
  backupUrl: string | null;
  backupMode: BackupMode;
  delaySec: number;
  platform: string;
}

export type RelayState = 'waiting' | 'buffering' | 'live' | 'reconnecting' | 'failed' | 'done';

export interface RelayStatus {
  state: RelayState;
  onBackup: boolean;
  /** A planned try (ms). */
  retryAt?: number;
  /** Why it failed, in plain words. */
  text?: string;
}

const PLAYLIST = 'live.m3u8';
/** A send stage up this long reached the platform (a refused key or a dead address ends it sooner). */
export const SENDING_SETTLE_MS = 5_000;

export class DelayRelay {
  readonly spec: RelaySpec;
  private readonly dir: string;
  private readonly deps: RelayDeps;
  private readonly startedAt: number;
  private gen = 0;
  private aChild: RelayChild | null = null;
  private aNextAt = 0;
  private aTries = 0;
  private aLastSeg = '';
  private sourceSeenAt: number | null = null;
  private sourceGone = false;
  private stopping = false;
  private bChild: RelayChild | null = null;
  private bGen = 1;
  private bNextAt = 0;
  private everSent = false;
  private retry: RetryState = { ...NEW_RETRY };
  private address: 'main' | 'backup' = 'main';
  private state: RelayState = 'waiting';
  private failText: string | undefined;
  private busy = false;
  private aborted = false;
  private bStartedAt = 0;

  constructor(spec: RelaySpec, dir: string, deps: RelayDeps, now: number) {
    this.spec = spec;
    this.dir = dir;
    this.deps = deps;
    this.startedAt = now;
  }

  status(): RelayStatus {
    return {
      state: this.state, onBackup: this.address === 'backup',
      ...(this.retry.nextAt ? { retryAt: this.retry.nextAt } : {}),
      ...(this.failText ? { text: this.failText } : {}),
    };
  }

  get finished(): boolean { return this.state === 'done'; }

  /** The host stopped the stream: play out what is buffered, then end. */
  stop(): void {
    this.stopping = true;
    this.aChild?.kill();
  }

  /** End now, without playing out (shutdown, or the destination removed). */
  abort(): void {
    this.aborted = true;
    this.stopping = true;
    this.sourceGone = true;
    this.aChild?.kill();
    this.bChild?.kill();
  }

  /** The host pressed Retry on a failed destination: a fresh set of tries, starting now. */
  retryNow(now: number): void {
    this.retry = onManualRetry();
    this.failText = undefined;
    this.bNextAt = now;
    if (this.state === 'failed') this.state = 'reconnecting';
  }

  async step(now: number): Promise<void> {
    if (this.busy || this.state === 'done') return;
    this.busy = true;
    try {
      await this.stepBuffer(now);
      this.stepSending(now);
      await this.stepSend(now);
      await this.finishIfDone();
    } finally {
      this.busy = false;
    }
  }

  private genDir(gen: number): string { return path.join(this.dir, String(gen)); }
  private playlistOf(gen: number): string { return path.join(this.genDir(gen), PLAYLIST); }

  private sourceDeadline(): number {
    return this.sourceSeenAt === null ? this.startedAt + SOURCE_WAIT_FIRST_MS : this.sourceSeenAt + SOURCE_WAIT_AGAIN_MS;
  }

  /** The stream is arriving while the buffer stage writes new pieces; it is gone after the wait without one. */
  private async watchBuffer(now: number): Promise<void> {
    const text = await this.deps.readText(this.playlistOf(this.gen));
    const lastSeg = text ? text.trim().split(/\r?\n/).filter((l) => l && !l.startsWith('#')).pop() ?? '' : '';
    if (lastSeg && lastSeg !== this.aLastSeg) { this.aLastSeg = lastSeg; this.sourceSeenAt = now; }
    if (now > this.sourceDeadline()) { this.sourceGone = true; this.aChild?.kill(); }
  }

  private async stepBuffer(now: number): Promise<void> {
    if (this.aChild) { await this.watchBuffer(now); return; }
    if (this.stopping || this.sourceGone || now < this.aNextAt) return;
    if (now > this.sourceDeadline()) { this.sourceGone = true; return; }
    // A new piece only when the last one got some of the stream (failed starts reuse it).
    if (this.gen === 0 || this.aLastSeg) this.gen += 1;
    this.aLastSeg = '';
    const gen = this.gen;
    const startedAt = now;
    // ffmpeg's HLS writer does not make its folder.
    await this.deps.makeDir(this.genDir(gen));
    this.aChild = this.deps.spawn(
      bufferArgs(this.spec.pullUrl, this.playlistOf(gen), path.join(this.genDir(gen), 's%06d.ts'), this.spec.delaySec),
      () => this.bufferEnded(startedAt),
    );
  }

  private bufferEnded(startedAt: number): void {
    this.aChild = null;
    // A killed buffer stage leaves its playlist open; closed here so the send stage plays it out and moves on.
    void this.deps.closePlaylist(this.playlistOf(this.gen)).catch(() => undefined);
    // A stage that ran a while had the stream: the next wait starts short again.
    const now = this.deps.now();
    this.aTries = now - startedAt > 5_000 ? 0 : this.aTries + 1;
    this.aNextAt = now + bufferRetryMs(this.aTries);
  }

  /** The oldest piece from `bGen` on that has a playlist, with its contents. */
  private async nextPiece(): Promise<{ gen: number; text: string } | null> {
    for (let g = this.bGen; g <= this.gen; g++) {
      const text = await this.deps.readText(this.playlistOf(g));
      if (text) return { gen: g, text };
    }
    return null;
  }

  /** The server this push goes to: the main one, or the backup after a failover. */
  private targetUrl(): string {
    const { target, backupUrl } = this.spec;
    return this.address === 'backup' && backupUrl ? backupUrl : target;
  }

  private async stepSend(now: number): Promise<void> {
    if (this.bChild || now < this.bNextAt || this.state === 'failed') return;
    if (this.retry.nextAt !== null && !retryDue(this.retry, now)) return;
    const piece = await this.nextPiece();
    if (!piece) {
      // Sent before and nothing new yet: the stream to Cue's media server is reconnecting.
      if (this.everSent && this.state === 'live') this.state = 'reconnecting';
      else if (!this.everSent) this.state = this.gen > 0 && this.sourceSeenAt !== null ? 'buffering' : 'waiting';
      return;
    }
    const start = startIndex(parsePlaylist(piece.text), this.spec.delaySec, !this.everSent);
    if (start === null) { this.state = 'buffering'; return; }
    // Resolved and checked before every push, and pinned: ffmpeg never resolves the name (target.ts).
    const pin = await this.deps.pin(this.targetUrl());
    if (!pin.ok) { this.fail(pin.reason); return; }
    const pinned: SendTarget = pin.target;
    if (retryDue(this.retry, now)) this.retry = onTried(this.retry);
    this.bGen = piece.gen;
    const sentAt = now;
    // A later start (after a drop, or a Retry) is a reconnect; the very first is still the delay filling.
    if (this.state !== 'live') this.state = this.everSent ? 'reconnecting' : 'buffering';
    this.everSent = true;
    this.bStartedAt = now;
    this.bChild = this.deps.spawn(sendArgs(this.playlistOf(piece.gen), start, pinned), (code) => this.sendEnded(code, sentAt));
  }

  /** The send stage has been up a few seconds: it reached the platform. */
  private stepSending(now: number): void {
    if (!this.bChild || now - this.bStartedAt < SENDING_SETTLE_MS) return;
    this.state = 'live';
    this.retry = onLive(this.retry, now);
  }

  private sendEnded(code: number | null, sentAt: number): void {
    this.bChild = null;
    const now = this.deps.now();
    if (code === 0) {
      // The end of a piece: the next one, if there is one, else the end of the show.
      this.bGen += 1;
      this.bNextAt = now;
      return;
    }
    if (this.aborted) return;
    if (now - sentAt > 60_000) this.retry = onLive(this.retry, now);
    this.retry = onFailed(this.retry, 'network', now);
    // A relay pushes one server at a time: "both" fails over like "failover" (see sendArgs).
    this.address = nextAddress(this.address, this.spec.backupMode === 'off' ? 'off' : 'failover', Boolean(this.spec.backupUrl));
    if (exhausted(this.retry)) this.fail('Could not reach the platform after six tries. A network problem between our server and theirs.');
    else this.state = 'reconnecting';
  }

  private fail(text: string): void {
    this.state = 'failed';
    this.failText = text;
    this.retry = { ...this.retry, nextAt: null };
  }

  private async finishIfDone(): Promise<void> {
    const sourceOver = this.sourceGone || (this.stopping && !this.aChild);
    if (!sourceOver || this.bChild || this.aChild) return;
    // Play out every piece the buffer stage finished before ending (not after an abort or giving up).
    if (!this.aborted && this.state !== 'failed' && (await this.nextPiece())) return;
    this.state = 'done';
    await this.deps.removeDir(this.dir).catch(() => undefined);
  }
}
