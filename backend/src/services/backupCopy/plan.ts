/**
 * The server's backup copy of each person (tracker rec-backup-cloud): while a
 * take runs, LiveKit records every person on stage to storage, so a take
 * survives a guest whose own recording or upload never finished (closed tab,
 * crashed browser, full disk). This file is the timing and decision math,
 * pure so services/backupCopy/__checks__/backup-plan.check.ts runs it.
 *
 * Three clocks:
 *   wall   seconds since the take started, pauses included (what LiveKit records)
 *   active seconds on the finished take, pauses left out (what local tracks use)
 *   file   seconds into one backup file (a piece starts at its wall offset)
 *
 * The backup keeps recording through a pause (stopping and restarting egress
 * would lose the first seconds after Resume); the paused stretches are cut out
 * here when the backup is used, using the take's pauses (utils/takePauses.ts).
 */

export interface Span { fromSec: number; toSec: number }
/** A pause on the finished take: at `atSec` (active clock), `durationSec` was left out. */
export interface Cut { atSec: number; durationSec: number }
/** One backup file of one person: a person who drops out and comes back has several. */
export interface BackupPiece { key: string; wallStartSec: number; durationSec: number }

/** Stretches shorter than this are start-up jitter, not lost media: never patched. */
export const MIN_PATCH_SEC = 2;

const round = (n: number): number => Math.round(n * 1000) / 1000;
const len = (s: Span): number => s.toSec - s.fromSec;

/** Sorted, overlapping or touching spans joined; empty ones dropped. */
export function mergeSpans(spans: ReadonlyArray<Span>): Span[] {
  const sorted = spans.filter((s) => Number.isFinite(s.fromSec) && Number.isFinite(s.toSec) && s.toSec > s.fromSec)
    .map((s) => ({ ...s })).sort((a, b) => a.fromSec - b.fromSec);
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.fromSec <= last.toSec) last.toSec = Math.max(last.toSec, s.toSec);
    else out.push(s);
  }
  return out;
}

/** What of `a` is not in `b`. */
export function subtractSpans(a: ReadonlyArray<Span>, b: ReadonlyArray<Span>): Span[] {
  const cutters = mergeSpans(b);
  const out: Span[] = [];
  for (const s of mergeSpans(a)) {
    let from = s.fromSec;
    for (const c of cutters) {
      if (c.toSec <= from || c.fromSec >= s.toSec) continue;
      if (c.fromSec > from) out.push({ fromSec: from, toSec: c.fromSec });
      from = Math.max(from, c.toSec);
    }
    if (from < s.toSec) out.push({ fromSec: from, toSec: s.toSec });
  }
  return out.map((s) => ({ fromSec: round(s.fromSec), toSec: round(s.toSec) }));
}

/** The take's pauses on the wall clock (each cut sits after the pauses before it). */
export function pausesOnWall(cuts: ReadonlyArray<Cut>): Span[] {
  let before = 0;
  return [...cuts].sort((a, b) => a.atSec - b.atSec).map((c) => {
    const fromSec = c.atSec + before;
    before += c.durationSec;
    return { fromSec, toSec: fromSec + c.durationSec };
  });
}

/** Where a wall-clock moment lands on the finished take; inside a pause it is the pause's cut. */
export function wallToActive(wallSec: number, cuts: ReadonlyArray<Cut>): number {
  let paused = 0;
  for (const p of pausesOnWall(cuts)) {
    if (wallSec <= p.fromSec) break;
    paused += Math.min(wallSec, p.toSec) - p.fromSec;
  }
  return round(Math.max(0, wallSec - paused));
}

/**
 * The parts of a backup file that are on the finished take, each with where
 * it lands (active clock) and where it is in the file. Paused stretches are
 * left out, so a piece recorded across a pause becomes two parts.
 */
export function pieceParts(piece: BackupPiece, cuts: ReadonlyArray<Cut>): Array<{ active: Span; fileFromSec: number }> {
  const start = piece.wallStartSec;
  const end = start + piece.durationSec;
  const live: Span[] = subtractSpans([{ fromSec: start, toSec: end }], pausesOnWall(cuts));
  return live.filter((w) => len(w) > 0).map((w) => {
    const fromSec = wallToActive(w.fromSec, cuts);
    return { active: { fromSec, toSec: round(fromSec + len(w)) }, fileFromSec: round(w.fromSec - start) };
  });
}

/** Everything a person's backup files cover on the finished take. */
export function backupCoverage(pieces: ReadonlyArray<BackupPiece>, cuts: ReadonlyArray<Cut>): Span[] {
  return mergeSpans(pieces.flatMap((p) => pieceParts(p, cuts).map((x) => x.active)));
}

/** A person's own recording as assembled: its length and the stretches holding real media. */
export interface LocalCopy { durationSec: number; covered: Span[] }

export type FallbackDecision =
  | { kind: 'none' }
  /** Nothing of theirs arrived: the backup is their recording. */
  | { kind: 'whole'; stretches: Span[] }
  /** Their recording arrived with holes (lost segments, a cut-off end, a late start): the backup fills them. */
  | { kind: 'patch'; stretches: Span[] };

/**
 * Which stretches of a person's take come from the backup. Only where the
 * backup has media and their own recording does not, and only stretches long
 * enough to be real loss; their own (better) recording always wins.
 */
export function decideFallback(local: LocalCopy | null, backup: ReadonlyArray<Span>, minSec = MIN_PATCH_SEC): FallbackDecision {
  const have = mergeSpans(backup).filter((s) => len(s) >= minSec);
  if (!have.length) return { kind: 'none' };
  if (!local) return { kind: 'whole', stretches: have };
  const missing = subtractSpans(have, local.covered).filter((s) => len(s) >= minSec);
  return missing.length ? { kind: 'patch', stretches: missing } : { kind: 'none' };
}

/** One piece of the output, in order: the person's own file, a backup file, or black and silence. */
export type TimelinePiece =
  | { src: 'local'; fromSec: number; toSec: number }
  | { src: 'backup'; piece: number; fromSec: number; toSec: number }
  | { src: 'blank'; durationSec: number };

const pieceLen = (p: TimelinePiece): number => (p.src === 'blank' ? p.durationSec : p.toSec - p.fromSec);

/** Backup parts (file ranges) for one stretch of the finished take, with blank where no backup has media. */
function backupFor(stretch: Span, pieces: ReadonlyArray<BackupPiece>, cuts: ReadonlyArray<Cut>): TimelinePiece[] {
  const parts = pieces.flatMap((p, piece) => pieceParts(p, cuts).map((x) => ({ ...x, piece })))
    .sort((a, b) => a.active.fromSec - b.active.fromSec);
  const out: TimelinePiece[] = [];
  let at = stretch.fromSec;
  for (const part of parts) {
    const from = Math.max(at, part.active.fromSec);
    const to = Math.min(stretch.toSec, part.active.toSec);
    if (to <= from) continue;
    if (from > at) out.push({ src: 'blank', durationSec: round(from - at) });
    const fileFrom = part.fileFromSec + (from - part.active.fromSec);
    out.push({ src: 'backup', piece: part.piece, fromSec: round(fileFrom), toSec: round(fileFrom + to - from) });
    at = to;
  }
  if (at < stretch.toSec) out.push({ src: 'blank', durationSec: round(stretch.toSec - at) });
  return out;
}

/**
 * The output, start to end of the finished take: the person's own file where
 * it is good, the backup in `stretches`. Their file is on the take's clock
 * already (the stitcher pads a late start), so local time = take time.
 */
export function buildTimeline(local: LocalCopy | null, stretches: ReadonlyArray<Span>, pieces: ReadonlyArray<BackupPiece>, cuts: ReadonlyArray<Cut>): TimelinePiece[] {
  const out: TimelinePiece[] = [];
  const localEnd = local?.durationSec ?? 0;
  const fill = (from: number, to: number) => {
    if (to - from <= 0.001) return;
    const ownTo = Math.min(to, localEnd);
    if (local && ownTo > from) out.push({ src: 'local', fromSec: round(from), toSec: round(ownTo) });
    const blankFrom = local ? Math.max(from, ownTo) : from;
    if (to - blankFrom > 0.001) out.push({ src: 'blank', durationSec: round(to - blankFrom) });
  };
  let at = 0;
  for (const s of mergeSpans(stretches)) {
    fill(at, s.fromSec);
    out.push(...backupFor(s, pieces, cuts));
    at = s.toSec;
  }
  fill(at, localEnd);
  return out.filter((p) => pieceLen(p) > 0.001);
}

export const timelineLength = (pieces: ReadonlyArray<TimelinePiece>): number => round(pieces.reduce((sum, p) => sum + pieceLen(p), 0));

/** The stream that carries a person's picture and voice: the camera, or the mic when the camera was off. */
export function primaryStream(streams: Partial<Record<string, unknown>> | undefined): 'camera' | 'audio' | null {
  if (streams?.camera) return 'camera';
  return streams?.audio ? 'audio' : null;
}

export type SettleAction = 'wait' | 'repair' | 'whole' | 'done';

/**
 * After the wait, per person, from their part of the take: still assembling
 * waits; their picture and voice saved means fill its holes; nothing saved
 * (never arrived, or failed before it was saved) means the backup is theirs.
 */
export function settleAction(part: { status: 'assembling' | 'ready' | 'error'; streams?: Partial<Record<string, unknown>> } | null): SettleAction {
  if (part?.status === 'assembling') return 'wait';
  if (part && primaryStream(part.streams)) return 'repair';
  if (!part || part.status === 'error') return 'whole';
  return 'done';
}

/** Retention: keys of backup files past their delete date and not yet deleted (services/backupCopy/retention.ts). */
export function expiredKeys(copy: { pieces?: Array<{ key: string; deleted?: boolean; deleteAfter?: Date | string }> } | undefined, now: number): string[] {
  return (copy?.pieces ?? [])
    .filter((p) => !p.deleted && p.deleteAfter && new Date(p.deleteAfter).getTime() <= now)
    .map((p) => p.key);
}
