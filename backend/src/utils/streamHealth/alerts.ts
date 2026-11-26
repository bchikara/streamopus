import type { DestinationHealth, HealthAlert, HealthSample, StatusLine } from './types';

/**
 * The Health panel's alerts, from the stream page's readings. Each alert has
 * hysteresis: it turns on only after its condition held for a while and turns
 * off only after a better value held for a while, so a reading hovering on the
 * line does not flash it. Only a destination that really failed is a 'fail'
 * (red); every other alert is a calm 'warn'.
 *
 * - Bitrate: under 60% of the minute before (a drop of more than 40%) for 10 s; off at 75% for 10 s.
 * - Frame rate: under 25 fps for 5 s; off at 27 fps for 5 s.
 * - Silence: quieter than -55 dBFS for 10 s while live; off at -45 dBFS for 2 s.
 */

export interface Gate {
  on: boolean;
  /** When the condition was first seen (while off) or when the alert turned on. */
  since: number | null;
  /** When the clearing value was first seen while on. */
  clearSince: number | null;
  /** The bitrate the drop is measured against, frozen while the drop lasts. */
  ref?: number;
}

export interface AlertState { bitrate: Gate; fps: Gate; silence: Gate }

const OFF: Gate = { on: false, since: null, clearSince: null };
export const NEW_ALERTS: AlertState = { bitrate: OFF, fps: OFF, silence: OFF };

export const RULES = {
  bitrateDrop: 0.6, bitrateBack: 0.75, bitrateOnMs: 10_000, bitrateOffMs: 10_000, bitrateMinBase: 100,
  fpsLow: 25, fpsBack: 27, fpsOnMs: 5_000, fpsOffMs: 5_000,
  silentDb: -55, soundDb: -45, silenceOnMs: 10_000, silenceOffMs: 2_000,
} as const;

/** One step of a hysteresis gate at `now`. `bad`: the alert's condition; `good`: the clearing condition. */
export function stepGate(g: Gate, bad: boolean, good: boolean, now: number, onMs: number, offMs: number): Gate {
  if (!g.on) {
    if (!bad) return { ...OFF };
    const since = g.since ?? now;
    return now - since >= onMs ? { on: true, since, clearSince: null, ref: g.ref } : { ...g, since };
  }
  if (!good) return { ...g, clearSince: null };
  const clearSince = g.clearSince ?? now;
  return now - clearSince >= offMs ? { ...OFF } : { ...g, clearSince };
}

/** The usual bitrate: the median of the readings from 70 s to 10 s ago (at least 3 of them). */
export function bitrateBaseline(samples: ReadonlyArray<HealthSample>, now: number): number | null {
  const v = samples.filter((s) => s.at >= now - 70_000 && s.at <= now - 10_000).map((s) => s.kbps).sort((a, b) => a - b);
  if (v.length < 3) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function stepBitrate(g: Gate, samples: ReadonlyArray<HealthSample>, kbps: number, now: number): Gate {
  const ref = g.on || g.since !== null ? g.ref ?? null : bitrateBaseline(samples, now);
  if (ref === null || ref < RULES.bitrateMinBase) return g.on ? stepGate(g, false, true, now, 0, 0) : { ...OFF };
  const next = stepGate({ ...g, ref }, kbps < ref * RULES.bitrateDrop, kbps >= ref * RULES.bitrateBack, now, RULES.bitrateOnMs, RULES.bitrateOffMs);
  return next.on || next.since !== null ? { ...next, ref } : next;
}

/** Feed the newest reading (the last of `samples`, oldest first). Off air, every alert resets. */
export function stepAlerts(state: AlertState, samples: ReadonlyArray<HealthSample>, live: boolean, now: number): AlertState {
  const last = samples[samples.length - 1];
  if (!live || !last) return NEW_ALERTS;
  return {
    bitrate: stepBitrate(state.bitrate, samples, last.kbps, now),
    fps: stepGate(state.fps, last.fps < RULES.fpsLow, last.fps >= RULES.fpsBack, now, RULES.fpsOnMs, RULES.fpsOffMs),
    silence: stepGate(state.silence, last.levelDb < RULES.silentDb, last.levelDb >= RULES.soundDb, now, RULES.silenceOnMs, RULES.silenceOffMs),
  };
}

/** The alerts that are on, in words. */
export function activeAlerts(state: AlertState, last: HealthSample | undefined, dests: ReadonlyArray<DestinationHealth>, now: number): HealthAlert[] {
  const out: HealthAlert[] = dests.filter((d) => d.state === 'failed').map((d) => ({
    kind: 'destination' as const, severity: 'fail' as const, since: d.since,
    text: `${d.platform === 'Custom' ? d.host || 'A destination' : d.platform} failed. ${d.text ?? ''}`.trim(),
  }));
  if (state.bitrate.on && state.bitrate.since !== null) {
    out.push({ kind: 'bitrate', severity: 'warn', since: state.bitrate.since, text: `Stream data dropped to ${Math.round(last?.kbps ?? 0)} kbps from about ${Math.round(state.bitrate.ref ?? 0)}.` });
  }
  if (state.fps.on && state.fps.since !== null) {
    out.push({ kind: 'fps', severity: 'warn', since: state.fps.since, text: `The stream is drawing ${Math.round(last?.fps ?? 0)} frames a second, under 25.` });
  }
  if (state.silence.on && state.silence.since !== null) {
    out.push({ kind: 'silence', severity: 'warn', since: state.silence.since, text: `No sound on air for ${Math.round((now - state.silence.since) / 1000)} s.` });
  }
  return out;
}

const nameOf = (d: DestinationHealth): string => (d.platform === 'Custom' ? d.host || 'Custom' : d.platform);
function list(names: string[]): string {
  const u = [...new Set(names)];
  return u.length <= 1 ? u.join('') : `${u.slice(0, -1).join(', ')} and ${u[u.length - 1]}`;
}

/** The one line at the top of the panel: calm unless something really failed. */
export function statusLine(dests: ReadonlyArray<DestinationHealth>, alerts: ReadonlyArray<HealthAlert>): StatusLine {
  const running = dests.filter((d) => d.state !== 'ended');
  if (running.length === 0) return { tone: 'idle', text: 'Not live.' };
  const failed = running.filter((d) => d.state === 'failed');
  if (failed.length === 1) return { tone: 'fail', text: `${nameOf(failed[0])} failed. ${failed[0].text ?? ''}`.trim() };
  if (failed.length > 1) return { tone: 'fail', text: `${list(failed.map(nameOf))} failed.` };
  const back = running.filter((d) => d.state === 'reconnecting');
  if (back.length) return { tone: 'warn', text: `${list(back.map(nameOf))} ${back.length === 1 ? 'is' : 'are'} reconnecting.` };
  const connecting = running.filter((d) => d.state === 'connecting');
  if (connecting.length) return { tone: 'warn', text: `Connecting to ${list(connecting.map(nameOf))}.` };
  const warn = alerts.find((a) => a.severity === 'warn');
  if (warn) return { tone: 'warn', text: warn.text };
  return { tone: 'ok', text: `All good. Live on ${list(running.map(nameOf))}.` };
}
