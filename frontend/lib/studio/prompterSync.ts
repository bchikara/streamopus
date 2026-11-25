/**
 * Shared teleprompter maths (server: backend/src/utils/prompterState.ts).
 *
 * Position is how far the reading line is through the script, 0..1, so a
 * guest with bigger text or a narrower window still lands on the same line.
 * The server keeps the last known spot with the server time it was taken and
 * the rate (script per second); a receiver carries it forward and eases its
 * own scroll toward that, so ten updates a second still read as smooth motion.
 */

export type ShareMode = 'view' | 'control';

export interface PrompterView {
  playing: boolean; speed: number; pos: number; rate: number; at: number; cmd: number;
  jump: { section: number; cmd: number } | null;
  driverId: string | null; driverName: string; scriptRev: number;
  shares?: Record<string, ShareMode | 'none'>;
  mode?: ShareMode | null;
}

/** Most reports a second the host's prompter sends while it moves. */
export const REPORT_EVERY_MS = 100;
/** A gap bigger than this is a jump: snap instead of gliding. */
export const SNAP_GAP = 0.08;
/** Time for a receiver to close most of a small gap. */
export const EASE_MS = 180;

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** Server clock minus this browser's clock, from a message stamped with the server's time. */
export function clockOffset(serverNow: number, localNow: number): number {
  return serverNow - localNow;
}

/** Where the host's prompter is at server time `serverNow`. */
export function targetPos(v: Pick<PrompterView, 'playing' | 'pos' | 'rate' | 'at'>, serverNow: number): number {
  if (!v.playing) return v.pos;
  return clamp01(v.pos + (v.rate * Math.max(0, serverNow - v.at)) / 1000);
}

/** One frame of easing from where the receiver is toward the target. */
export function approach(current: number, target: number, dtMs: number): number {
  const gap = target - current;
  if (Math.abs(gap) > SNAP_GAP) return target;
  return current + gap * (1 - Math.exp(-Math.max(0, dtMs) / EASE_MS));
}

/** The reading line sits at the top of the text when scrollTop is 0 (the prompter pads above it). */
export function posFromScroll(scrollTop: number, textHeight: number): number {
  return textHeight > 0 ? clamp01(scrollTop / textHeight) : 0;
}

export function scrollFromPos(pos: number, textHeight: number): number {
  return clamp01(pos) * Math.max(0, textHeight);
}

/** The local prompter's pixel speed (Teleprompter.tsx) as script per second. */
export function rateFor(speed: number, size: number, textHeight: number): number {
  return textHeight > 0 ? (speed * 0.12 * size * 1.45) / textHeight : 0;
}

export interface Sent { at: number; playing: boolean; speed: number; pos: number }

/** Send now? Play, pause and speed changes go at once; movement at most every REPORT_EVERY_MS. */
export function shouldReport(last: Sent | null, now: number, cur: Omit<Sent, 'at'>): boolean {
  if (!last) return true;
  if (cur.playing !== last.playing || cur.speed !== last.speed) return true;
  if (now - last.at < REPORT_EVERY_MS) return false;
  return Math.abs(cur.pos - last.pos) > 1e-4;
}

export interface Block { tag: string; text: string }

/**
 * The script's sections for "jump to": its headings when it has any,
 * otherwise each paragraph that holds text. Labels are one short line.
 */
export function pickSections(blocks: Block[]): { index: number; label: string }[] {
  const heading = /^h[1-6]$/i;
  const withText = blocks.map((b, index) => ({ ...b, index, text: b.text.replace(/\s+/g, ' ').trim() })).filter((b) => b.text);
  const heads = withText.filter((b) => heading.test(b.tag));
  const chosen = heads.length ? heads : withText;
  return chosen.map((b) => ({ index: b.index, label: b.text.length > 48 ? `${b.text.slice(0, 47)}…` : b.text }));
}

/** The host's one-line summary of who has the script. */
export function shareSummary(shares: PrompterView['shares'], guestCount: number): string {
  if (!shares) return '';
  const all = shares.guests;
  const people = Object.entries(shares).filter(([k, v]) => k !== 'guests' && v !== 'none').length;
  const off = Object.entries(shares).filter(([k, v]) => k !== 'guests' && v === 'none').length;
  if (all && all !== 'none') {
    const n = Math.max(0, guestCount - off);
    return `Shared with ${off ? `${n} of ${guestCount}` : 'all'} guests`;
  }
  if (people === 0) return '';
  return `Shared with ${people} guest${people === 1 ? '' : 's'}`;
}

/** The mode one guest has, as the host's menu shows it (mirrors the server's modeFor). */
export function modeOf(shares: PrompterView['shares'], userId: string): ShareMode | null {
  if (!shares) return null;
  const own = shares[userId];
  if (own === 'none') return null;
  if (own) return own;
  return shares.guests && shares.guests !== 'none' ? shares.guests : null;
}
