import type { AudioProcessorOptions, LocalAudioTrack, Track, TrackProcessor } from 'livekit-client';
import { logger } from '@/lib/logger';
import { readStudioSound } from '@/lib/prefs/studioSound';
import { holdAudioContext, type AudioHold } from '@/lib/audio/sharedAudioContext';
import { LiveDspChain, loadLiveWorklet } from './chain';
import { captureOverrides, LIVE_DSP_DEFAULT, loadLiveDsp, planChain, reportOf, saveLiveDsp, type AudioReport, type ChainPlan, type LiveDsp } from './settings';
import type { VoiceEffect } from './voiceEffects';
import type { LiveMeter } from './worklet';

/**
 * This browser's live mic processing (tracker audio-live-dsp), as one module-level store the studio
 * panel reads and LiveKitManager attaches. The chain is a LiveKit TrackProcessor on the published mic,
 * so `LocalAudioTrack.mediaStreamTrack` (what LiveKit sends AND what lib/recording records) is the
 * processed track.
 *
 * Attached the first time the person turns processing or a voice effect on (until then the mic is
 * untouched, as before this feature), and then kept for the rest of the call, passing the sound
 * through when everything is off, so the published and recorded track never changes object again.
 * A take that was already running when it was first attached keeps the plain mic until it stops (the
 * recorder holds the track it started with); the panel says so. It waits for the page's AudioContext
 * to run: a processor on a suspended context would send silence.
 */

const NAME = 'cue-live-dsp';

export interface LiveSoundState {
  deviceId: string;
  dsp: LiveDsp;
  fx: VoiceEffect;
  /** Guests: the host allows voice effects (host and producers always may). */
  fxAllowed: boolean;
  plan: ChainPlan;
  /** The chain is on the published mic. */
  attached: boolean;
  /** Waiting for the page's audio to start (a click or key press). */
  waiting: boolean;
}

const caps = () => ({ worklet: typeof AudioWorkletNode !== 'undefined' && workletOk, cores: typeof navigator === 'undefined' ? 0 : navigator.hardwareConcurrency || 0 });
let workletOk = true;
let noiseSuppression = readStudioSoundSafe();
let state: LiveSoundState = { deviceId: 'default', dsp: LIVE_DSP_DEFAULT, fx: 'none', fxAllowed: true, plan: planChain(LIVE_DSP_DEFAULT, 'none', { noiseSuppression }, caps()), attached: false, waiting: false };
const listeners = new Set<() => void>();
const meters = new Set<(m: LiveMeter) => void>();

function readStudioSoundSafe(): boolean {
  try { return readStudioSound().noiseSuppression; } catch { return true; }
}

let hold: AudioHold | null = null;
let current: { track: LocalAudioTrack; onAttached: () => void } | null = null;
let attaching: Promise<void> | null = null;
/** The mic as captured (the processor's input), for its device and capture settings. */
let rawTrack: MediaStreamTrack | null = null;

class MicProcessor implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
  name = NAME;
  processedTrack?: MediaStreamTrack;
  chain: LiveDspChain | null = null;

  async init(opts: AudioProcessorOptions): Promise<void> {
    workletOk = await loadLiveWorklet(opts.audioContext);
    this.chain = new LiveDspChain(opts.audioContext, workletOk);
    this.chain.onMeter((m) => meters.forEach((cb) => cb(m)));
    this.chain.connectSource(opts.track);
    selectDevice(opts.track);
    this.chain.apply(state.plan);
    this.processedTrack = this.chain.track;
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    if (!this.chain) { await this.init(opts); return; }
    this.chain.connectSource(opts.track);
    selectDevice(opts.track);
  }

  async destroy(): Promise<void> {
    this.chain?.destroy();
    this.chain = null;
    this.processedTrack = undefined;
    hold?.release();
    hold = null;
    set({ attached: false });
  }
}

const processor = new MicProcessor();

function set(next: Partial<LiveSoundState>): void {
  const merged = { ...state, ...next };
  const fx = merged.fxAllowed ? merged.fx : 'none';
  state = { ...merged, fx, plan: planChain(merged.dsp, fx, { noiseSuppression }, caps()) };
  processor.chain?.apply(state.plan);
  listeners.forEach((l) => l());
}

export const liveSound = {
  get: (): LiveSoundState => state,
  subscribe: (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  onMeter: (cb: (m: LiveMeter) => void): (() => void) => { meters.add(cb); return () => { meters.delete(cb); }; },
  report: (): AudioReport => reportOf(state.plan, state.dsp),
};

/** A change to this mic's settings: stored for this device, applied now, the chain attached if needed. */
export function setLiveDsp(patch: Partial<LiveDsp>): void {
  const dsp = { ...state.dsp, ...patch };
  saveLiveDsp(state.deviceId, dsp);
  set({ dsp });
  void ensureAttached();
  void syncCapture();
}

export function setVoiceEffect(fx: VoiceEffect): void {
  set({ fx });
  void ensureAttached();
}

export function setFxAllowed(allowed: boolean): void {
  if (allowed !== state.fxAllowed) set({ fxAllowed: allowed });
}

/** The raw mic's device and noise suppression: settings are per device; the gate rule reads the real capture. */
function selectDevice(raw: MediaStreamTrack): void {
  rawTrack = raw;
  const s = raw.getSettings();
  noiseSuppression = typeof s.noiseSuppression === 'boolean' ? s.noiseSuppression : readStudioSoundSafe();
  const deviceId = s.deviceId || 'default';
  set(deviceId === state.deviceId ? {} : { deviceId, dsp: loadLiveDsp(deviceId) });
}

const wanted = (): boolean => state.dsp.on || state.fx !== 'none';

function whenRunning(ctx: AudioContext): Promise<void> {
  if (ctx.state === 'running') return Promise.resolve();
  set({ waiting: true });
  return new Promise((resolve) => {
    const on = () => { if (ctx.state === 'running') { ctx.removeEventListener('statechange', on); set({ waiting: false }); resolve(); } };
    ctx.addEventListener('statechange', on);
    void ctx.resume().catch(() => undefined);
  });
}

async function ensureAttached(): Promise<void> {
  const cur = current;
  if (!cur || state.attached || !wanted()) return;
  if (attaching) return attaching;
  attaching = (async () => {
    try {
      hold = hold ?? holdAudioContext();
      if (!hold) { workletOk = false; return; }
      await whenRunning(hold.ctx);
      if (current !== cur || cur.track.getProcessor()?.name === NAME) return;
      cur.track.setAudioContext(hold.ctx);
      await cur.track.setProcessor(processor);
      set({ attached: true });
      cur.onAttached();
    } catch (err) {
      logger.warn('[live-dsp] mic processing could not start; the mic stays as captured', { error: String(err) });
    } finally { attaching = null; }
  })();
  return attaching;
}

/**
 * The studio published its mic (LiveKitManager). Reads this device's settings, and attaches the chain
 * now when something is on. `onAttached` rebuilds the local streams (the recorder's copy).
 */
export async function attachMicProcessing(track: LocalAudioTrack, onAttached: () => void): Promise<void> {
  current = { track, onAttached };
  if (track.getProcessor()?.name === NAME) return;
  set({ attached: false });
  selectDevice(track.mediaStreamTrack);
  await ensureAttached();
}

/** Capture constraints for this mic, Studio sound plus the compressor's rule (no browser auto volume). */
export function micCapture(deviceId: string | null | undefined): Record<string, boolean | string> {
  return { ...readStudioSound(), ...captureOverrides(loadLiveDsp(deviceId)), ...(deviceId ? { deviceId } : {}) };
}

/** Turning the compressor on or off mid-call: reopen the mic with or without the browser's auto volume. */
async function syncCapture(): Promise<void> {
  const track = current?.track;
  if (!track || track.isMuted) return;
  const agcNow = rawTrack?.getSettings().autoGainControl;
  const agcWanted = captureOverrides(state.dsp).autoGainControl ?? readStudioSound().autoGainControl;
  if (typeof agcNow !== 'boolean' || agcNow === agcWanted) return;
  try {
    await track.restartTrack({ ...readStudioSound(), autoGainControl: agcWanted, ...(state.deviceId !== 'default' ? { deviceId: state.deviceId } : {}) });
  } catch (err) {
    logger.debug('[live-dsp] mic not reopened for auto volume', { error: String(err) });
  }
}
