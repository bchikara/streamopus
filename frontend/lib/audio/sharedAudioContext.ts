import { logger } from '@/lib/logger';

/**
 * One AudioContext per page. Every meter, ducker, soundboard, clip player and
 * chime borrows it with `holdAudioContext()` and gives it back with
 * `release()`, disconnecting its own nodes; nobody closes it. Each context
 * runs its own audio render thread, so a studio with a meter per tile, the
 * mute nudge, the backstage report, the ducker and the soundboard used to
 * keep eight or more threads busy (and Safari caps how many may exist).
 * While nobody holds it the context is suspended, so an idle studio does not
 * run audio rendering at all.
 *
 * Allowed exceptions (lib/audio/__checks__/studio-perf.check.mjs): a context
 * that needs its own sample rate (PcmRecorder), its own output device
 * (TestSound's setSinkId), or is a throwaway probe of the output clock
 * (audioClock) is created where it is used, marked `audio-context-ok`.
 */

const IDLE_SUSPEND_MS = 3000;

let ctx: AudioContext | null = null;
let holders = 0;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let gestureArmed = false;

function resumeSoon(c: AudioContext): void {
  if (c.state !== 'suspended') return;
  c.resume().catch((err: unknown) => logger.debug('[audio] resume deferred until the page is used', { error: String(err) }));
}

/** Browsers start audio suspended until the page is used: resume on the next press if anyone is listening. */
function armGestureResume(): void {
  if (gestureArmed || typeof window === 'undefined') return;
  gestureArmed = true;
  const wake = () => { if (ctx && holders > 0) resumeSoon(ctx); };
  window.addEventListener('pointerdown', wake, { capture: true });
  window.addEventListener('keydown', wake, { capture: true });
}

function current(): AudioContext | null {
  if (ctx && ctx.state !== 'closed') return ctx;
  try {
    ctx = new AudioContext();
  } catch (err) {
    logger.warn('[audio] Web Audio unavailable', { error: String(err) });
    ctx = null;
    return null;
  }
  armGestureResume();
  return ctx;
}

export interface AudioHold {
  ctx: AudioContext;
  /** Give the context back. Call once, after disconnecting your nodes. */
  release: () => void;
}

/** Borrow the page's AudioContext (running, or resuming on the next press); null when Web Audio is missing. */
export function holdAudioContext(): AudioHold | null {
  const c = current();
  if (!c) return null;
  holders += 1;
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  resumeSoon(c);
  let released = false;
  return {
    ctx: c,
    release: () => {
      if (released) return;
      released = true;
      holders = Math.max(0, holders - 1);
      if (holders > 0 || idleTimer) return;
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (holders === 0 && ctx && ctx.state === 'running') {
          ctx.suspend().catch((err: unknown) => logger.debug('[audio] suspend failed', { error: String(err) }));
        }
      }, IDLE_SUSPEND_MS);
    },
  };
}

/** A short two-tone chime on the shared context (stream dropped, test sounds). */
export function playChime(tones: readonly number[], { gap = 0.22, peak = 0.3, length = 0.35 } = {}): void {
  const hold = holdAudioContext();
  if (!hold) return;
  const { ctx: c } = hold;
  const now = c.currentTime;
  const nodes: AudioNode[] = [];
  tones.forEach((hz, i) => {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, now + i * gap);
    gain.gain.exponentialRampToValueAtTime(peak, now + i * gap + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * gap + length);
    osc.connect(gain).connect(c.destination);
    osc.start(now + i * gap);
    osc.stop(now + i * gap + length + 0.05);
    nodes.push(osc, gain);
  });
  setTimeout(() => { nodes.forEach((n) => n.disconnect()); hold.release(); }, (tones.length * gap + length) * 1000 + 300);
}
