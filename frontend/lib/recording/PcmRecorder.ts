import { logger } from '@/lib/logger';
import { explainNoSound, judgeAudioClock, reportAudioClock } from '@/lib/media/audioClock';

/**
 * Lossless mic recording: a drop-in for the parts of MediaRecorder that
 * LocalRecorder uses, producing 48 kHz 16-bit mono WAV instead of Opus.
 * Firefox cannot feed a microphone into an AudioContext of another rate
 * ("Connecting AudioNodes from AudioContexts with different sample-rate is
 * currently not supported"), so where the mic runs at 44.1 kHz the WAV is
 * written at the mic's own rate instead (still lossless; the server's stitch
 * reads the rate from the header).
 * Browsers cannot encode WAV, so an AudioWorklet (public/pcm-capture.worklet.js)
 * hands over raw samples. Riverside and Zencastr record WAV the same way.
 *
 * Chunks come out every `timeslice` ms like MediaRecorder's, so the crash
 * journal and segment uploads work unchanged. The first chunk carries the WAV
 * header with the length marked unknown (0xFFFFFFFF): the file is written
 * before its length is known, ffmpeg reads such files to the end, and the
 * server's stitch writes a proper header. Any delay before the first samples
 * arrive is filled with silence, so the track lines up with the video.
 */

export const PCM_SAMPLE_RATE = 48_000;
export const PCM_MIME = 'audio/wav';
const BYTES_PER_SAMPLE = 2;
/** No samples this long after start means the audio engine never ran (e.g. suspended by the browser). */
const STALL_MS = 4000;

type State = 'inactive' | 'recording' | 'paused';

export function wavHeader(sampleRate = PCM_SAMPLE_RATE, channels = 1): ArrayBuffer {
  const b = new ArrayBuffer(44);
  const v = new DataView(b);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 0xffffffff, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * channels * BYTES_PER_SAMPLE, true);
  v.setUint16(32, channels * BYTES_PER_SAMPLE, true); v.setUint16(34, 8 * BYTES_PER_SAMPLE, true);
  str(36, 'data'); v.setUint32(40, 0xffffffff, true);
  return b;
}

export class PcmRecorder {
  readonly mimeType = PCM_MIME;
  state: State = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  private readonly stream: MediaStream;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private pending: ArrayBuffer[] = [];
  private headerSent = false;
  private startedAt = 0;
  private gotSamples = false;
  private timer: number | null = null;
  private stallTimer: number | null = null;
  private ctxOpenedAt = 0;
  /** The WAV's sample rate: PCM_SAMPLE_RATE, or the mic's own where the browser cannot convert (see above). */
  private rate = PCM_SAMPLE_RATE;

  constructor(stream: MediaStream) {
    this.stream = stream;
  }

  start(timeslice?: number): void {
    if (this.state !== 'inactive') return;
    this.state = 'recording';
    this.startedAt = performance.now();
    void this.open().catch((err) => this.fail(err));
    if (timeslice) this.timer = window.setInterval(() => this.emit(), timeslice);
    this.stallTimer = window.setTimeout(() => this.checkStall(), STALL_MS);
  }

  /** No samples yet: say why when the computer's audio clock is frozen (lib/media/audioClock), so the person can fix it. */
  private checkStall(): void {
    if (this.gotSamples || this.state === 'inactive') return;
    const ctx = this.ctx;
    const clock = ctx ? judgeAudioClock(ctx.state, ctx.currentTime, performance.now() - this.ctxOpenedAt) : 'unknown';
    if (clock === 'stalled') reportAudioClock('stalled');
    this.fail(new Error(explainNoSound(clock) ?? 'The lossless audio recorder received no sound'));
  }

  private async open(): Promise<void> {
    const track = this.stream.getAudioTracks().find((t) => t.readyState === 'live');
    if (!track) throw new Error('No live microphone for lossless audio');
    const { ctx, source } = this.connect(new MediaStream([track]));
    this.ctx = ctx;
    this.rate = ctx.sampleRate;
    this.ctxOpenedAt = performance.now();
    await ctx.audioWorklet.addModule('/pcm-capture.worklet.js');
    if (this.state === 'inactive') return;
    const blockFrames = Math.round(ctx.sampleRate / 10);
    const node = new AudioWorkletNode(ctx, 'pcm-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { blockFrames } });
    node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => this.take(e.data);
    // Kept in the graph (silent) so the browser keeps pulling samples through it.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(node).connect(mute).connect(ctx.destination);
    this.node = node;
    if (ctx.state === 'suspended') await ctx.resume();
  }

  /** The mic into a 48 kHz context, or into one at the mic's own rate where the browser refuses to convert (Firefox, NotSupportedError). */
  private connect(input: MediaStream): { ctx: AudioContext; source: MediaStreamAudioSourceNode } {
    // audio-context-ok: the lossless copy needs its own fixed sample rate, which a shared context cannot change.
    const ctx = new AudioContext({ sampleRate: PCM_SAMPLE_RATE });
    try {
      return { ctx, source: ctx.createMediaStreamSource(input) };
    } catch (err) {
      void ctx.close().catch(() => undefined);
      if (!(err instanceof DOMException && err.name === 'NotSupportedError')) throw err;
      // audio-context-ok: a context at the device's own rate, the one Firefox can connect a mic of that rate to.
      const own = new AudioContext();
      logger.info('[PcmRecorder] lossless audio at the microphone\'s own rate', { sampleRate: own.sampleRate });
      return { ctx: own, source: own.createMediaStreamSource(input) };
    }
  }

  private take(buf: ArrayBuffer): void {
    if (this.state === 'inactive' && this.headerSent) return;
    if (!this.gotSamples) {
      this.gotSamples = true;
      // Silence for the time it took the audio engine to start, so sample 0 is when start() was called.
      const leadFrames = Math.max(0, Math.round(((performance.now() - this.startedAt) / 1000) * this.rate) - buf.byteLength / BYTES_PER_SAMPLE);
      if (leadFrames > 0) this.pending.push(new Int16Array(leadFrames).buffer);
    }
    if (this.state === 'paused') return;
    this.pending.push(buf);
  }

  /** Hands what has been captured since the last chunk to ondataavailable. */
  private emit(): void {
    if (this.pending.length === 0) return;
    const parts: BlobPart[] = this.headerSent ? this.pending : [wavHeader(this.rate), ...this.pending];
    this.headerSent = true;
    this.pending = [];
    this.ondataavailable?.({ data: new Blob(parts, { type: PCM_MIME }) });
  }

  pause(): void { if (this.state === 'recording') this.state = 'paused'; }
  resume(): void { if (this.state === 'paused') this.state = 'recording'; }

  stop(): void {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.clearTimers();
    const finish = () => {
      this.emit();
      this.close();
      this.onstop?.();
    };
    // Ask the worklet for its partly filled block, then finish once it has arrived (or after a moment).
    const node = this.node;
    if (!node) { finish(); return; }
    const done = window.setTimeout(finish, 250);
    node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => { this.pending.push(e.data); window.clearTimeout(done); finish(); };
    node.port.postMessage('flush');
  }

  private clearTimers(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    if (this.stallTimer !== null) window.clearTimeout(this.stallTimer);
    this.timer = null;
    this.stallTimer = null;
  }

  private close(): void {
    try { this.node?.disconnect(); } catch { /* already gone */ }
    this.node = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }

  private fail(err: unknown): void {
    const error = err instanceof Error ? err : new Error(String(err));
    logger.error('[PcmRecorder] lossless audio capture failed', error);
    this.onerror?.(Object.assign(new Event('error'), { message: error.message }) as Event);
  }
}
