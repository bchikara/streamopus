import { DUCK_TICK_MS, GATE_CLOSED, LIVE_DUCK, dbToGain, duckStep, gateStep, rmsDb, type DuckSettings, type GateState } from './liveDuck';

/**
 * The live ducker's ears: listens to the voice tracks (an analyser per track,
 * never connected to the speakers), and every DUCK_TICK_MS works out the
 * music's gain with the pure envelope in liveDuck.ts. Used by the stream
 * renderer for a clip it plays and by the studio browser that sends a bed or
 * clip to the room, so both duck the same way from the same voices.
 * Remote WebRTC audio only reaches Web Audio while it also plays in an
 * element; both pages already play their voices.
 */

interface Tap { src: MediaStreamAudioSourceNode; an: AnalyserNode }

const REFRESH_TICKS = 25;

export class VoiceSidechain {
  private taps = new Map<string, Tap>();
  private gate: GateState = GATE_CLOSED;
  private db = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticks = 0;
  private buf = new Float32Array(1024);

  constructor(
    private ctx: AudioContext,
    private voices: () => MediaStreamTrack[],
    private onGain: (gain: number) => void,
    private settings: DuckSettings = LIVE_DUCK,
  ) {}

  start(): void {
    if (this.timer) return;
    this.refresh();
    this.timer = setInterval(() => this.tick(), DUCK_TICK_MS);
  }

  /** Back to full level and stops listening. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.taps.forEach((t) => { t.src.disconnect(); });
    this.taps.clear();
    this.gate = GATE_CLOSED;
    this.db = 0;
    this.onGain(1);
  }

  private refresh(): void {
    const live = this.voices().filter((t) => t.readyState === 'live' && t.kind === 'audio');
    const ids = new Set(live.map((t) => t.id));
    this.taps.forEach((tap, id) => { if (!ids.has(id)) { tap.src.disconnect(); this.taps.delete(id); } });
    for (const track of live) {
      if (this.taps.has(track.id)) continue;
      try {
        const src = this.ctx.createMediaStreamSource(new MediaStream([track]));
        const an = this.ctx.createAnalyser();
        an.fftSize = this.buf.length;
        src.connect(an);
        this.taps.set(track.id, { src, an });
      } catch {
        // A track that ended between the check and here; the next refresh drops it.
      }
    }
  }

  private level(): number {
    let loudest = -Infinity;
    this.taps.forEach((tap) => {
      tap.an.getFloatTimeDomainData(this.buf);
      loudest = Math.max(loudest, rmsDb(this.buf));
    });
    return loudest;
  }

  private tick(): void {
    if (++this.ticks % REFRESH_TICKS === 0) this.refresh();
    this.gate = gateStep(this.gate, this.level(), DUCK_TICK_MS, this.settings);
    const next = duckStep(this.db, this.gate.open, DUCK_TICK_MS, this.settings);
    if (next === this.db) return;
    this.db = next;
    this.onGain(dbToGain(next));
  }
}

/** Moves a gain node to `gain` smoothly between ticks (the envelope itself sets attack and release). */
export function followGain(node: GainNode, gain: number): void {
  const t = node.context.currentTime;
  node.gain.cancelScheduledValues(t);
  node.gain.setTargetAtTime(gain, t, 0.01);
}
