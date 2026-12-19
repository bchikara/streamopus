import { applyOp, emptyDoc, type BoardDoc, type BoardOp, type LogEntry } from './whiteboardDoc';

/**
 * A client's copy of the whiteboard (tracker web-whiteboard). `confirmed` is
 * the board as of the server's `seq`; `pending` are this client's own ops the
 * server has not echoed yet, drawn on top so a stroke appears under the pen at
 * once. Each server entry applies in seq order and drops the pending op with
 * its cid; a gap in seq means something was missed and the caller fetches
 * what it lacks. Pending ops the server refused or never answered fall away
 * after PENDING_MS, so the board settles on the server's version.
 *
 * Points are queued locally at pointer speed and leave in batches: `outgoing`
 * merges the unsent points of one stroke into a single op (every BATCH_MS).
 * Pure (no React): checked by lib/stage/__checks__/whiteboard.check.mjs.
 */

export const BATCH_MS = 50;
export const PENDING_MS = 6_000;

export interface PendingOp { cid: string; op: BoardOp; at: number; sent: boolean }
export interface Synced { confirmed: BoardDoc; seq: number; pending: PendingOp[]; gap: boolean }

export const emptySynced = (): Synced => ({ confirmed: emptyDoc(), seq: 0, pending: [], gap: false });

/** The server's whole board: replaces what we had; our pending ops stay on top until echoed or stale. */
export function fromSnapshot(s: Synced, doc: BoardDoc, seq: number): Synced {
  return { ...s, confirmed: doc, seq, gap: false };
}

/** Entries from the server, in any order: applied in seq order, duplicates ignored, a missing seq flags a gap. */
export function receive(s: Synced, entries: LogEntry[]): Synced {
  let out = s;
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    if (e.seq <= out.seq) continue;
    if (e.seq !== out.seq + 1) return { ...out, gap: true };
    out = { ...out, confirmed: applyOp(out.confirmed, e.op), seq: e.seq, pending: out.pending.filter((p) => p.cid !== e.cid) };
  }
  return out;
}

/** One of our own changes, shown at once and queued to send. */
export function queueLocal(s: Synced, op: BoardOp, cid: string, now: number): Synced {
  return { ...s, pending: [...s.pending, { cid, op, at: now, sent: false }] };
}

/** The server refused these: they go, the board falls back to its version. */
export const drop = (s: Synced, cids: string[]): Synced => ({ ...s, pending: s.pending.filter((p) => !cids.includes(p.cid)) });

/** Pending ops older than PENDING_MS are dropped (sent but never echoed). */
export function prune(s: Synced, now: number): Synced {
  const keep = s.pending.filter((p) => !p.sent || now - p.at < PENDING_MS);
  return keep.length === s.pending.length ? s : { ...s, pending: keep };
}

/**
 * What to send now: the unsent ops, with consecutive point batches of the
 * same stroke merged into one op under a new cid. The merged pending entries
 * are replaced by the op actually sent, so the echo removes exactly it.
 */
export function outgoing(s: Synced, newCid: () => string, now: number): { s: Synced; send: Array<{ cid: string; op: BoardOp }> } {
  const unsent = s.pending.filter((p) => !p.sent);
  if (!unsent.length) return { s, send: [] };
  const merged: PendingOp[] = [];
  for (const p of unsent) {
    const last = merged[merged.length - 1];
    if (last && last.op.t === 'pts' && p.op.t === 'pts' && last.op.id === p.op.id && last.op.p === p.op.p) {
      merged[merged.length - 1] = { ...last, op: { ...last.op, pts: [...last.op.pts, ...p.op.pts] } };
    } else merged.push({ ...p, cid: p.op.t === 'pts' ? newCid() : p.cid });
  }
  const sent = merged.map((p) => ({ ...p, sent: true, at: now }));
  return { s: { ...s, pending: [...s.pending.filter((p) => p.sent), ...sent] }, send: sent.map((p) => ({ cid: p.cid, op: p.op })) };
}

/** The board to draw: confirmed with our pending ops on top. */
export const viewOf = (s: Synced): BoardDoc => s.pending.reduce((d, p) => applyOp(d, p.op), s.confirmed);

/** Pen colours: the brand kit's colours (deduplicated, solid) plus black and white, the way Zoom and Miro start from a brand palette. */
export function boardColors(brand: Record<string, string> | null | undefined): string[] {
  const fromBrand = Object.values(brand ?? {}).map((c) => (typeof c === 'string' && /^#[0-9a-fA-F]{6}/.test(c) ? c.slice(0, 7).toUpperCase() : '')).filter(Boolean);
  const base = fromBrand.length ? fromBrand : ['#C7F000', '#FF3B1F', '#2F6BFF'];
  return Array.from(new Set(['#000000', '#FFFFFF', ...base])).slice(0, 8);
}
