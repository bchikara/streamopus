import type { PlayerEngine } from '@/lib/edit/player/engine';
import { leadOf, type TakePlan } from '@/lib/edit/voiceover';
import { MAX_UPLOAD_BYTES } from '@/lib/edit/soundsApi';
import { logger } from '@/lib/logger';
import { micLatency, recorderType } from './mic';
import { voiceJournal } from './voiceJournal';

/**
 * One voiceover take: the microphone recorded while the edit plays from the
 * take's start, the way Camtasia and iMovie record narration against the
 * timeline (and what Clipchamp users ask for: the video playing while they
 * talk).
 *
 * Keeping the voice in step with the picture:
 * - The recorder starts first, then the player; the player only starts its
 *   clock once every file it shows is ready. The time between the two (and
 *   the microphone's own reported delay) is measured on one clock and later
 *   skipped at the start of the file (`lead`, lib/edit/voiceover.ts leadOf).
 * - If the picture stops to load mid-take, the recorder pauses with it and
 *   resumes when it moves again, so the voice never runs ahead of the
 *   picture (words spoken while it waits are not kept; the card says
 *   "Waiting for the video").
 * - It stops by itself at the end of the plan (the edit's end, or the end of
 *   the selection being replaced), when the player is paused from anywhere,
 *   or when the microphone goes away; whatever was recorded is kept.
 * Every second of sound also goes to the browser's journal (voiceJournal.ts).
 */

export type StopReason = 'stop' | 'end' | 'lost' | 'full' | 'left';
export interface TakeResult { blob: Blob; lead: number; seconds: number; reason: StopReason }
interface Hooks { tick: (seconds: number, paused: boolean) => void; done: (r: TakeResult) => void }

/** Stop a little under the upload cap (lib/edit/soundsApi.ts), about 45 minutes of voice at 128 kbps. */
const FULL_BYTES = MAX_UPLOAD_BYTES - 2 * 1024 * 1024;

export class TakeRecorder {
  private rec: MediaRecorder | null = null;
  private readonly chunks: Blob[] = [];
  private seq = 0;
  private bytes = 0;
  private recStart: number | null = null;
  private clockStart: number | null = null;
  private lead = 0;
  private seconds = 0;
  private paused = false;
  private stopped = false;
  private reason: StopReason = 'stop';
  private offTime: () => void = () => undefined;
  private offState: () => void = () => undefined;
  private readonly onEnded = () => this.stop('lost');

  constructor(private readonly stream: MediaStream, private readonly player: PlayerEngine, private readonly plan: TakePlan, private readonly journalId: string, private readonly hooks: Hooks) {}

  /** Starts recording and playing from the plan's start (the player is already there). Throws when the browser cannot record. */
  start(): void {
    const type = recorderType();
    const rec = new MediaRecorder(this.stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 128000 });
    this.rec = rec;
    rec.ondataavailable = (e) => this.keep(e.data);
    rec.onstart = (e) => { this.recStart = e.timeStamp > 0 ? e.timeStamp : performance.now(); this.measure(); };
    rec.onstop = () => this.finish();
    rec.onerror = (e) => { logger.warn('voiceover: recorder error', { error: String((e as Event & { error?: unknown }).error) }); this.stop('lost'); };
    for (const t of this.stream.getAudioTracks()) t.addEventListener('ended', this.onEnded);
    rec.start(1000);
    this.player.play();
    this.offTime = this.player.onTime((t) => this.onTime(t));
    this.offState = this.player.subscribe(() => this.onState());
  }

  get mime(): string { return this.rec?.mimeType || recorderType() || 'audio/webm'; }

  stop(reason: StopReason): void {
    if (this.stopped) return;
    this.stopped = true;
    this.reason = reason;
    this.offTime();
    this.offState();
    for (const t of this.stream.getAudioTracks()) t.removeEventListener('ended', this.onEnded);
    this.player.pause();
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop();
    else this.finish();
  }

  private keep(data: Blob): void {
    if (!data.size) return;
    this.chunks.push(data);
    this.bytes += data.size;
    void voiceJournal.add(this.journalId, this.seq++, data);
    if (this.bytes > FULL_BYTES) this.stop('full');
  }

  private onTime(t: number): void {
    if (this.stopped) return;
    const st = this.player.getState();
    if (this.clockStart === null && t > this.plan.at + 0.0005 && st.playing && !st.waiting) {
      // The clock has moved on since it started: when it started, on the same clock as the recorder's start.
      this.clockStart = performance.now() - (t - this.plan.at) * 1000;
      this.measure();
    }
    this.seconds = Math.max(0, t - this.plan.at);
    this.hooks.tick(this.seconds, this.paused);
    if (t >= this.plan.until - 0.005) this.stop('end');
  }

  /** The picture waits for a file: the recorder waits with it. Paused from the transport (or anywhere): the take ends. */
  private onState(): void {
    const rec = this.rec;
    if (this.stopped || !rec) return;
    const st = this.player.getState();
    if (!st.playing) { this.stop('stop'); return; }
    if (this.clockStart === null) return;
    if (st.waiting && rec.state === 'recording') { rec.pause(); this.paused = true; this.hooks.tick(this.seconds, true); }
    else if (!st.waiting && rec.state === 'paused') { rec.resume(); this.paused = false; this.hooks.tick(this.seconds, false); }
  }

  private measure(): void {
    if (this.recStart === null || this.clockStart === null) return;
    this.lead = leadOf(this.recStart, this.clockStart, micLatency(this.stream));
    void voiceJournal.update(this.journalId, { lead: this.lead });
  }

  private finish(): void {
    this.hooks.done({ blob: new Blob(this.chunks, { type: this.mime }), lead: this.lead, seconds: this.seconds, reason: this.reason });
  }
}
