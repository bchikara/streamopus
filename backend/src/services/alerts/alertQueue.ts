import type { AlertEvent } from '../../utils/alertEvent';

/**
 * One alert at a time per session, like Streamlabs' alert box: events wait
 * in arrival order, the next starts only after the current one's time plus a
 * short gap, so two never overlap. The host can pause (the one on screen
 * finishes, nothing new starts), skip (the one on screen goes now) and clear
 * the line. Everything outside (templates, speech, broadcasting, timers) is
 * passed in, so the rules run in a check without a server. State is in
 * memory: one backend instance runs a session's studio.
 */

export const ALERT_QUEUE_MAX = 30;
/** Quiet time between two alerts so the out animation finishes, ms. */
export const ALERT_GAP_MS = 700;
const RECENT = 8;

export interface AlertPlay { id: string; event: AlertEvent; ms: number; startedAt: number; speech: string | null }
export interface AlertsSnapshot { paused: boolean; playing: AlertPlay | null; waiting: AlertEvent[]; recent: AlertEvent[] }
/** How an event will play, or null to skip it (its kind is turned off in the template). */
export interface Prepared { ms: number; speech: string | null }

export interface QueueDeps {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  prepare: (sessionId: string, event: AlertEvent) => Promise<Prepared | null>;
  play: (sessionId: string, play: AlertPlay) => void;
  stop: (sessionId: string, playId: string) => void;
  changed: (sessionId: string, snapshot: AlertsSnapshot) => void;
}

interface SessionLine { waiting: AlertEvent[]; playing: AlertPlay | null; starting: boolean; paused: boolean; recent: AlertEvent[]; timer: unknown }

export type EnqueueResult = { ok: true; position: number } | { ok: false; reason: 'full' };

export class AlertQueue {
  private lines = new Map<string, SessionLine>();

  constructor(private readonly deps: QueueDeps) {}

  private line(sessionId: string): SessionLine {
    let l = this.lines.get(sessionId);
    if (!l) {
      l = { waiting: [], playing: null, starting: false, paused: false, recent: [], timer: null };
      this.lines.set(sessionId, l);
    }
    return l;
  }

  snapshot(sessionId: string): AlertsSnapshot {
    const l = this.lines.get(sessionId);
    if (!l) return { paused: false, playing: null, waiting: [], recent: [] };
    return { paused: l.paused, playing: l.playing, waiting: [...l.waiting], recent: [...l.recent] };
  }

  enqueue(sessionId: string, event: AlertEvent): EnqueueResult {
    const l = this.line(sessionId);
    if (l.waiting.length >= ALERT_QUEUE_MAX) return { ok: false, reason: 'full' };
    l.waiting.push(event);
    this.emit(sessionId);
    this.advance(sessionId);
    return { ok: true, position: l.waiting.length };
  }

  setPaused(sessionId: string, paused: boolean): void {
    const l = this.line(sessionId);
    if (l.paused === paused) return;
    l.paused = paused;
    this.emit(sessionId);
    if (!paused) this.advance(sessionId);
    else this.tidy(sessionId);
  }

  /** The alert on screen goes now; the next one starts unless paused. */
  skip(sessionId: string): void {
    const l = this.lines.get(sessionId);
    if (!l?.playing) return;
    const id = l.playing.id;
    this.deps.clearTimer(l.timer);
    l.timer = null;
    l.playing = null;
    this.deps.stop(sessionId, id);
    this.emit(sessionId);
    this.advance(sessionId);
  }

  /** Everything waiting is dropped; the one on screen finishes. */
  clear(sessionId: string): void {
    const l = this.lines.get(sessionId);
    if (!l || l.waiting.length === 0) return;
    l.waiting = [];
    this.emit(sessionId);
    this.tidy(sessionId);
  }

  /** The session ended: stop timers, forget it. */
  forget(sessionId: string): void {
    const l = this.lines.get(sessionId);
    if (!l) return;
    this.deps.clearTimer(l.timer);
    this.lines.delete(sessionId);
  }

  private emit(sessionId: string): void {
    this.deps.changed(sessionId, this.snapshot(sessionId));
  }

  /** An idle, unpaused line holds nothing worth keeping. */
  private tidy(sessionId: string): void {
    const l = this.lines.get(sessionId);
    if (l && !l.paused && !l.playing && !l.starting && l.waiting.length === 0) this.lines.delete(sessionId);
  }

  private advance(sessionId: string): void {
    const l = this.lines.get(sessionId);
    if (!l || l.paused || l.playing || l.starting) return;
    const event = l.waiting.shift();
    if (!event) { this.tidy(sessionId); return; }
    l.starting = true;
    this.deps.prepare(sessionId, event)
      .catch((): Prepared => ({ ms: 5000, speech: null }))
      .then((prep) => this.begin(sessionId, l, event, prep));
  }

  private begin(sessionId: string, l: SessionLine, event: AlertEvent, prep: Prepared | null): void {
    l.starting = false;
    // Forgotten while the template or voice was being prepared.
    if (this.lines.get(sessionId) !== l) return;
    if (!prep) { this.emit(sessionId); this.advance(sessionId); return; }
    const play: AlertPlay = { id: event.id, event, ms: prep.ms, startedAt: this.deps.now(), speech: prep.speech };
    l.playing = play;
    l.recent = [event, ...l.recent].slice(0, RECENT);
    this.deps.play(sessionId, play);
    l.timer = this.deps.setTimer(() => this.finish(sessionId, play.id), prep.ms + ALERT_GAP_MS);
    this.emit(sessionId);
  }

  private finish(sessionId: string, playId: string): void {
    const l = this.lines.get(sessionId);
    if (!l || l.playing?.id !== playId) return;
    l.playing = null;
    l.timer = null;
    this.emit(sessionId);
    this.advance(sessionId);
  }
}
