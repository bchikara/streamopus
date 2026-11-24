import type { MeterReading } from '../loudness';
import type { AudioGraph } from './channel';

/**
 * The mix meter: the `cue-meter` worklet (fxWorklet.ts) listening to the monitor bus, what the
 * speakers get. It reports every 100 ms; the latest reading is kept for the editor to draw. Nothing
 * runs until the worklets are loaded (no meter in a browser without AudioWorklet).
 */
export class MixMeter {
  private node: AudioWorkletNode | null = null;
  private last: MeterReading | null = null;
  private at = 0;
  private gone = false;

  constructor(private readonly graph: AudioGraph) {
    void graph.ready.then((ok) => { if (ok && !this.gone) this.start(); });
  }

  private start(): void {
    const { ctx, monitor } = this.graph;
    if (!ctx || !monitor || ctx.state === 'closed') return;
    this.node = new AudioWorkletNode(ctx, 'cue-meter', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    this.node.port.onmessage = (e: MessageEvent<MeterReading>) => { this.last = e.data; this.at = performance.now(); };
    monitor.connect(this.node);
    // Its output is silence; connected so the browser keeps running it.
    this.node.connect(ctx.destination);
  }

  /** The latest reading, or null when there is none from the last half second (paused, or not loaded). */
  read(): MeterReading | null {
    return this.last && performance.now() - this.at < 500 ? this.last : null;
  }

  destroy(): void {
    this.gone = true;
    if (this.node) { this.node.port.onmessage = null; this.node.disconnect(); this.graph.monitor?.disconnect(this.node); }
    this.node = null;
  }
}
