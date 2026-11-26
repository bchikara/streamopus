/**
 * Live ducking: while anyone on stage talks, a music bed (or a clip marked
 * "Duck under voices") drops by `depthDb` and comes back when they stop. The
 * radio "talk-over" ducker, and what OBS's sidechain compressor and vMix's
 * audio ducking do: a fixed drop with a short attack and a longer release,
 * so the music dips quickly under the first word and swells back gently.
 *
 * Pure, so the stream renderer (app/egress) and the studio (the browser that
 * sends the sound to the room) run the exact same envelope from the same
 * voice levels, and the checks can drive it with a made-up voice sequence.
 * The envelope moves in a straight line in dB: `attackMs` to go all the way
 * down, `releaseMs` to come all the way back.
 */

export interface DuckSettings {
  /** How far the music drops while someone talks, in dB (negative). */
  depthDb: number;
  /** Time to go from full level to fully ducked. */
  attackMs: number;
  /** Time to come back from fully ducked to full level. */
  releaseMs: number;
  /** A voice at or above this level (RMS, dBFS) counts as talking. */
  thresholdDb: number;
  /** Talking is held this long after the level drops, so the gaps between words do not pump the music. */
  holdMs: number;
}

export const LIVE_DUCK: DuckSettings = { depthDb: -12, attackMs: 150, releaseMs: 600, thresholdDb: -45, holdMs: 250 };

/** How often the live duckers look at the voices. */
export const DUCK_TICK_MS = 20;

export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const gainToDb = (g: number): number => (g > 0 ? 20 * Math.log10(g) : -Infinity);

/** RMS level of a block of samples in dBFS; -Infinity for silence. */
export function rmsDb(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
  return gainToDb(rms);
}

export interface GateState { open: boolean; heldMs: number }
export const GATE_CLOSED: GateState = { open: false, heldMs: 0 };

/** Is someone talking, given the loudest voice's level now and `dtMs` since the last look. */
export function gateStep(prev: GateState, levelDb: number, dtMs: number, s: DuckSettings = LIVE_DUCK): GateState {
  if (levelDb >= s.thresholdDb) return { open: true, heldMs: 0 };
  if (!prev.open) return GATE_CLOSED;
  const heldMs = prev.heldMs + dtMs;
  return heldMs >= s.holdMs ? GATE_CLOSED : { open: true, heldMs };
}

/** The ducker's level in dB (0 = full, `depthDb` = fully ducked) after `dtMs`, moving toward where `speaking` wants it. */
export function duckStep(currentDb: number, speaking: boolean, dtMs: number, s: DuckSettings = LIVE_DUCK): number {
  const depth = Math.min(0, s.depthDb);
  if (depth === 0) return 0;
  const target = speaking ? depth : 0;
  const span = Math.abs(depth);
  const rate = span / Math.max(1, speaking ? s.attackMs : s.releaseMs);
  const step = rate * dtMs;
  const next = currentDb > target ? Math.max(target, currentDb - step) : Math.min(target, currentDb + step);
  // Rounding in the steps must not leave the music a hair under full (or above the depth) for good.
  return Math.abs(next - target) < 1e-9 ? target : next;
}

/**
 * The music's gain after each step of a talking sequence (one entry per `stepMs`,
 * true while someone talks; the hold is not applied, the sequence already says who talks).
 */
export function duckEnvelope(talking: readonly boolean[], stepMs: number, s: DuckSettings = LIVE_DUCK): number[] {
  let db = 0;
  return talking.map((on) => {
    db = duckStep(db, on, stepMs, s);
    return dbToGain(db);
  });
}

/** The whole live chain for a level sequence: gate (with hold) then envelope. Gains per step. */
export function duckFromLevels(levelsDb: readonly number[], stepMs: number, s: DuckSettings = LIVE_DUCK): number[] {
  let gate = GATE_CLOSED;
  let db = 0;
  return levelsDb.map((level) => {
    gate = gateStep(gate, level, stepMs, s);
    db = duckStep(db, gate.open, stepMs, s);
    return dbToGain(db);
  });
}
