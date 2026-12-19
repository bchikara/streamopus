/**
 * Is the computer's sound running? Web Audio follows the output device's
 * clock. On a Mac with the lid closed and the built-in speakers still the
 * output, Chrome's AudioContext reports 'running' but its currentTime stays at
 * about 0.005 s, so mic meters read silence and the lossless WAV recorder
 * (lib/recording/PcmRecorder) receives nothing. This checks the clock really
 * moves. Kept free of app imports so __checks__ can load it directly.
 */

export type AudioClockState = 'unknown' | 'checking' | 'running' | 'stalled' | 'suspended' | 'unsupported';

/** The one line people see when the clock is stalled (green room, studio, lossless failure). */
export const SOUND_PAUSED_MESSAGE =
  'Your computer’s sound is paused, so Cue can’t hear your mic level or save lossless audio. Open the laptop lid or pick other speakers/headphones in your sound settings, then try again.';

export const PROBE_WAIT_MS = 1500;
/** Below this many seconds of advance the wait is too short to judge. */
const MIN_JUDGED_MS = 500;
/** Timers run late, never early, so two thirds of the wall time is a safe floor for a working clock. */
const MIN_ADVANCE_RATIO = 2 / 3;
const RESUME_TIMEOUT_MS = 400;

/**
 * Pure decision: the context's state, how far its clock moved, and over how
 * much wall time. A suspended context is not stalled: it only needs a click.
 */
export function judgeAudioClock(contextState: string, advanceSeconds: number, waitedMs: number): AudioClockState {
  if (contextState === 'suspended') return 'suspended';
  if (contextState !== 'running') return 'unknown';
  if (!(waitedMs >= MIN_JUDGED_MS) || !Number.isFinite(advanceSeconds)) return 'unknown';
  return advanceSeconds >= (waitedMs / 1000) * MIN_ADVANCE_RATIO ? 'running' : 'stalled';
}

/** Should a "received no sound" failure be explained as paused sound? */
export function explainNoSound(clock: AudioClockState): string | null {
  return clock === 'stalled' ? SOUND_PAUSED_MESSAGE : null;
}

/** Said when a lossless take is running (or failed) while the sound is paused: the WAV copy is being lost. */
export const LOSSLESS_LOST_MESSAGE =
  'Lossless audio is not being saved: your computer’s sound is paused. Open the laptop lid or pick other speakers/headphones in your sound settings, then try again.';

export type SoundNotice = 'none' | 'paused' | 'lossless';

/** What the studio shows: nothing, the calm paused line, or the stronger line while a lossless take loses its WAV. */
export function soundNotice(clock: AudioClockState, losslessRecording: boolean): SoundNotice {
  if (clock !== 'stalled') return 'none';
  return losslessRecording ? 'lossless' : 'paused';
}

let current: AudioClockState = 'unknown';
const listeners = new Set<(state: AudioClockState) => void>();

export function getAudioClock(): AudioClockState {
  return current;
}

/** Shared result: the green room, the studio and the recorder all report here. */
export function reportAudioClock(state: AudioClockState): void {
  if (state === current) return;
  current = state;
  listeners.forEach((fn) => fn(state));
}

export function subscribeAudioClock(fn: (state: AudioClockState) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

async function tryResume(ctx: AudioContext): Promise<void> {
  if (ctx.state !== 'suspended') return;
  // Without a user gesture resume() can stay pending forever, so it gets a moment, not a promise.
  await Promise.race([ctx.resume().catch(() => undefined), wait(RESUME_TIMEOUT_MS)]);
}

let inFlight: Promise<AudioClockState> | null = null;

async function runProbe(waitMs: number): Promise<AudioClockState> {
  if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') return 'unsupported';
  let ctx: AudioContext | null = null;
  try {
    // audio-context-ok: a throwaway probe of the output clock, opened on demand and closed at once (stand-in tested in audio-clock.check.mjs).
    ctx = new window.AudioContext();
    await tryResume(ctx);
    if (ctx.state === 'suspended') return 'suspended';
    const startClock = ctx.currentTime;
    const startWall = performance.now();
    await wait(waitMs);
    return judgeAudioClock(ctx.state, ctx.currentTime - startClock, performance.now() - startWall);
  } catch {
    return 'unsupported';
  } finally {
    void ctx?.close().catch(() => undefined);
  }
}

/** Opens a throwaway AudioContext, waits, and reports whether its clock moved. Concurrent calls share one probe. */
export function probeAudioClock(waitMs: number = PROBE_WAIT_MS): Promise<AudioClockState> {
  if (inFlight) return inFlight;
  if (current !== 'running' && current !== 'stalled') reportAudioClock('checking');
  inFlight = runProbe(waitMs).then((state) => {
    inFlight = null;
    reportAudioClock(state);
    return state;
  });
  return inFlight;
}
