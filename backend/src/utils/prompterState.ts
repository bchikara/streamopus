/**
 * The host's shared teleprompter (socket/handlers/prompterHandlers.ts).
 *
 * One state per session, kept on the server so a late joiner or a reconnect
 * lands on the right line: whether it is playing, its speed, where it is
 * (`pos`, 0..1 through the script at the reading line, measured at server
 * time `at`) and how fast that moves (`rate`, script per second, reported by
 * the host's own prompter, which is the one the host reads). A receiver
 * works out the live spot as pos + rate * (now - at) while playing.
 *
 * Who may do what:
 * - Only the host shares or unshares the script, with one guest or every
 *   guest, as 'view' (the guest's prompter follows the host's) or 'control'
 *   (the guest scrolls their own copy).
 * - Only a producer drives the host's prompter (play, pause, speed, a spot,
 *   a section), and only after taking it; the host can take it back any time.
 * - Only the host's prompter reports where it is. A report made before the
 *   host's prompter applied the producer's latest command is dropped, so a
 *   report in flight cannot undo a producer's pause or jump.
 * - A guest reads the host's script only while it is shared with them.
 */

export type ShareMode = 'view' | 'control';
export type ShareTarget = 'guests' | string;
export type Role = 'host' | 'producer' | 'guest';

export const SPEED_MIN = 0.5;
export const SPEED_MAX = 10;
export const DEFAULT_SPEED = 4;
/** Position reports closer together than this are dropped (about 10 a second at most). */
export const REPORT_GAP_MS = 80;
/** Script per second: generous upper bound so a broken report cannot fling receivers. */
export const RATE_MAX = 0.5;

export interface PrompterState {
  playing: boolean;
  speed: number;
  pos: number;
  rate: number;
  at: number;
  /** Bumped on every producer command; the host's reports carry the last one they applied. */
  cmd: number;
  /** The section a producer jumped to, with the command that asked for it. */
  jump: { section: number; cmd: number } | null;
  driverId: string | null;
  driverName: string;
  /** userId or 'guests' to a mode; 'none' turns one guest off while every guest has it. */
  shares: Record<string, ShareMode | 'none'>;
  /** Bumped when the host saves the script, so readers fetch it again. */
  scriptRev: number;
}

export type Command =
  | { action: 'play' }
  | { action: 'pause' }
  | { action: 'speed'; value: number }
  | { action: 'seek'; value: number }
  | { action: 'section'; value: number };

export interface Report { pos: number; rate: number; playing: boolean; speed: number; cmd: number }

export type Result = { ok: true; state: PrompterState } | { ok: false; error: string };

const OBJECT_ID = /^[0-9a-f]{24}$/;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export function emptyPrompter(now: number): PrompterState {
  return { playing: false, speed: DEFAULT_SPEED, pos: 0, rate: 0, at: now, cmd: 0, jump: null, driverId: null, driverName: '', shares: {}, scriptRev: 0 };
}

/** Where the prompter is now, carried forward from its last known spot. */
export function livePos(s: Pick<PrompterState, 'playing' | 'pos' | 'rate' | 'at'>, now: number): number {
  if (!s.playing) return s.pos;
  return clamp(s.pos + (s.rate * Math.max(0, now - s.at)) / 1000, 0, 1);
}

/** Rebase the position to `now` before changing play state or speed, so nothing jumps. */
function settle(s: PrompterState, now: number): PrompterState {
  return { ...s, pos: livePos(s, now), at: now };
}

export function normalizeSpeed(v: unknown): number | null {
  if (!finite(v)) return null;
  return clamp(Math.round(v * 2) / 2, SPEED_MIN, SPEED_MAX);
}

export function normalizeShareTarget(v: unknown): ShareTarget | null {
  if (v === 'guests') return 'guests';
  return typeof v === 'string' && OBJECT_ID.test(v) ? v : null;
}

export function modeFor(s: Pick<PrompterState, 'shares'>, userId: string): ShareMode | null {
  const own = s.shares[userId];
  if (own === 'none') return null;
  if (own) return own;
  return s.shares.guests && s.shares.guests !== 'none' ? s.shares.guests : null;
}

/**
 * Host only. `targetRole` is the target's role in this session (null when
 * not on it); only guests can be shared with. mode 'off' unshares.
 */
export function applyShare(s: PrompterState, role: Role | null, target: ShareTarget, targetRole: Role | null, mode: unknown): Result {
  if (role !== 'host') return { ok: false, error: 'Only the host shares the script.' };
  if (mode !== 'view' && mode !== 'control' && mode !== 'off') return { ok: false, error: 'Choose View only or Can control.' };
  if (target !== 'guests' && targetRole !== 'guest') return { ok: false, error: 'You can share the script with guests only.' };
  const shares = { ...s.shares };
  if (target === 'guests') {
    if (mode === 'off') {
      delete shares.guests;
      for (const k of Object.keys(shares)) if (shares[k] === 'none') delete shares[k];
    } else shares.guests = mode;
  } else if (mode === 'off') {
    if (shares.guests) shares[target] = 'none';
    else delete shares[target];
  } else shares[target] = mode;
  return { ok: true, state: { ...s, shares } };
}

/** A producer takes or hands back the host's prompter; the host can only take it back. */
export function applyDrive(s: PrompterState, role: Role | null, by: string, byName: string, on: boolean): Result {
  if (on) {
    if (role !== 'producer') return { ok: false, error: 'Only a producer can run the host\'s prompter.' };
    return { ok: true, state: { ...s, driverId: by, driverName: byName.slice(0, 80) || 'A producer' } };
  }
  if (role === 'host' || (role === 'producer' && s.driverId === by)) return { ok: true, state: { ...s, driverId: null, driverName: '' } };
  return { ok: false, error: 'Only the host or the producer running it can hand the prompter back.' };
}

export function readCommand(raw: unknown): Command | null {
  if (!raw || typeof raw !== 'object') return null;
  const { action, value } = raw as { action?: unknown; value?: unknown };
  if (action === 'play' || action === 'pause') return { action };
  if (action === 'speed') { const v = normalizeSpeed(value); return v === null ? null : { action, value: v }; }
  if (action === 'seek' && finite(value)) return { action, value: clamp(value, 0, 1) };
  if (action === 'section' && finite(value) && Number.isInteger(value) && value >= 0 && value < 500) return { action, value };
  return null;
}

/** A producer's command: only the producer who took the prompter. */
export function applyCommand(s: PrompterState, role: Role | null, by: string, command: Command, now: number): Result {
  if (role !== 'producer' || s.driverId !== by) return { ok: false, error: 'Take the prompter first.' };
  const base = settle(s, now);
  const cmd = s.cmd + 1;
  switch (command.action) {
    case 'play': return { ok: true, state: { ...base, playing: true, cmd } };
    case 'pause': return { ok: true, state: { ...base, playing: false, cmd } };
    case 'speed': {
      // The host's prompter answers with the new rate; scale the old one meanwhile so receivers keep pace.
      const rate = s.speed > 0 ? (base.rate * command.value) / s.speed : base.rate;
      return { ok: true, state: { ...base, speed: command.value, rate: clamp(rate, 0, RATE_MAX), cmd } };
    }
    case 'seek': return { ok: true, state: { ...base, pos: command.value, cmd } };
    case 'section': return { ok: true, state: { ...base, jump: { section: command.value, cmd }, cmd } };
  }
}

export function readReport(raw: unknown): Report | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const speed = normalizeSpeed(r.speed);
  if (!finite(r.pos) || !finite(r.rate) || typeof r.playing !== 'boolean' || speed === null || !finite(r.cmd)) return null;
  return { pos: clamp(r.pos, 0, 1), rate: clamp(r.rate, 0, RATE_MAX), playing: r.playing, speed, cmd: Math.max(0, Math.floor(r.cmd)) };
}

/**
 * The host's prompter says where it is. Dropped when it comes from anyone
 * else, when it predates the producer's latest command, or when it is too
 * soon after the last one and changes nothing but the position.
 */
export function applyReport(s: PrompterState, role: Role | null, r: Report, lastAt: number, now: number): Result {
  if (role !== 'host') return { ok: false, error: 'Only the host\'s prompter reports its place.' };
  if (r.cmd < s.cmd) return { ok: false, error: 'stale' };
  const changes = r.playing !== s.playing || r.speed !== s.speed;
  if (!changes && now - lastAt < REPORT_GAP_MS) return { ok: false, error: 'too-soon' };
  return { ok: true, state: { ...s, pos: r.pos, rate: r.rate, playing: r.playing, speed: r.speed, at: now } };
}

export function mayReadScript(s: Pick<PrompterState, 'shares'>, role: Role | null, userId: string): boolean {
  if (role === 'host' || role === 'producer') return true;
  return role === 'guest' && modeFor(s, userId) !== null;
}

/** What the crew sees (everything) and what a guest sees (no one else's share, their own mode). */
export interface PrompterView {
  playing: boolean; speed: number; pos: number; rate: number; at: number; cmd: number;
  jump: PrompterState['jump']; driverId: string | null; driverName: string; scriptRev: number;
  shares?: PrompterState['shares']; mode?: ShareMode | null;
}

export function crewView(s: PrompterState): PrompterView {
  return { ...s, shares: { ...s.shares } };
}

export function guestView(s: PrompterState, userId: string): PrompterView {
  return {
    playing: s.playing, speed: s.speed, pos: s.pos, rate: s.rate, at: s.at, cmd: s.cmd, jump: s.jump,
    driverId: null, driverName: '', scriptRev: s.scriptRev, mode: modeFor(s, userId),
  };
}

/** Reads a stored value back safely (older or damaged values become a fresh state). */
export function readPrompter(raw: unknown, now: number): PrompterState {
  const base = emptyPrompter(now);
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<PrompterState>;
  const shares: PrompterState['shares'] = {};
  if (r.shares && typeof r.shares === 'object') {
    for (const [k, v] of Object.entries(r.shares)) {
      if ((k === 'guests' || OBJECT_ID.test(k)) && (v === 'view' || v === 'control' || v === 'none')) shares[k] = v;
    }
  }
  return {
    playing: r.playing === true,
    speed: normalizeSpeed(r.speed) ?? DEFAULT_SPEED,
    pos: finite(r.pos) ? clamp(r.pos, 0, 1) : 0,
    rate: finite(r.rate) ? clamp(r.rate, 0, RATE_MAX) : 0,
    at: finite(r.at) ? r.at : now,
    cmd: finite(r.cmd) ? r.cmd : 0,
    jump: r.jump && finite(r.jump.section) && finite(r.jump.cmd) ? { section: r.jump.section, cmd: r.jump.cmd } : null,
    driverId: typeof r.driverId === 'string' && OBJECT_ID.test(r.driverId) ? r.driverId : null,
    driverName: typeof r.driverName === 'string' ? r.driverName.slice(0, 80) : '',
    shares,
    scriptRev: finite(r.scriptRev) ? r.scriptRev : 0,
  };
}
