import {
  applyOp, emptyState, pageOf, MAX_HISTORY, MAX_LOG,
  type BoardDoc, type BoardOp, type BoardState, type HistoryStep, type Item, type LogEntry,
} from './whiteboardDoc';

/**
 * The server's side of the whiteboard: ops are committed in arrival order,
 * each gets the next seq and joins a bounded log, and each person has their
 * own undo and redo (Miro and FigJam undo only your own changes, never a
 * co-author's). Undo is a new op in the log, so every screen applies it in
 * order like any other change. Pure: checked by utils/__checks__/whiteboard.check.ts.
 */

const UNDOABLE: readonly string[] = ['add', 'move', 'text', 'del', 'clear', 'restore'];

/** The op that takes `op` back, read from the board before `op` is applied; null when it changes nothing. */
export function inverseOf(doc: BoardDoc, op: BoardOp): BoardOp | null {
  if (op.t === 'add') return pageOf(doc, op.p) && !pageOf(doc, op.p)?.items.some((x) => x.id === op.item.id) ? { t: 'del', p: op.p, ids: [op.item.id] } : null;
  if (op.t === 'restore') return { t: 'del', p: op.p, ids: op.items.map((x) => x.id) };
  const page = 'p' in op ? pageOf(doc, op.p) : undefined;
  if (!page) return null;
  if (op.t === 'move') {
    const ids = op.ids.filter((id) => page.items.some((x) => x.id === id));
    return ids.length ? { t: 'move', p: op.p, ids, dx: -op.dx, dy: -op.dy } : null;
  }
  if (op.t === 'text') {
    const it = page.items.find((x) => x.id === op.id);
    return it && (it.k === 'text' || it.k === 'note') && it.text !== op.text ? { t: 'text', p: op.p, id: op.id, text: it.text } : null;
  }
  if (op.t === 'del' || op.t === 'clear') {
    const set = op.t === 'del' ? new Set(op.ids) : null;
    const items: Item[] = [];
    const at: number[] = [];
    page.items.forEach((x, i) => { if (!set || set.has(x.id)) { items.push(x); at.push(i); } });
    return items.length ? { t: 'restore', p: op.p, items, at } : null;
  }
  return null;
}

const push = (list: HistoryStep[] | undefined, step: HistoryStep): HistoryStep[] => [...(list ?? []), step].slice(-MAX_HISTORY);

function append(state: BoardState, by: string, cid: string, op: BoardOp, doc: BoardDoc): { state: BoardState; entry: LogEntry } {
  const entry: LogEntry = { seq: state.seq + 1, by, cid, op };
  return { state: { ...state, doc, seq: entry.seq, log: [...state.log, entry].slice(-MAX_LOG) }, entry };
}

/**
 * Commit one op from `by`. A change that can be taken back goes on their undo
 * stack and empties their redo stack (a new change ends the redo chain, like
 * every editor). Returns null when the op changes nothing, so no-ops never
 * reach the log.
 */
export function commit(state: BoardState, by: string, cid: string, op: BoardOp): { state: BoardState; entry: LogEntry } | null {
  const doc = applyOp(state.doc, op);
  if (doc === state.doc) return null;
  const inv = UNDOABLE.includes(op.t) ? inverseOf(state.doc, op) : null;
  const out = append(state, by, cid, op, doc);
  if (!inv) return out;
  const hist = { undo: { ...state.hist.undo, [by]: push(state.hist.undo[by], { op, inv }) }, redo: { ...state.hist.redo, [by]: [] } };
  return { state: { ...out.state, hist }, entry: out.entry };
}

/**
 * Undo (or redo) the newest of `by`'s own steps that still changes something:
 * a step whose items someone else already erased is skipped, the way a
 * shared board's undo moves on past what is gone.
 */
function step(state: BoardState, by: string, cid: string, from: 'undo' | 'redo'): { state: BoardState; entry: LogEntry } | null {
  const to = from === 'undo' ? 'redo' : 'undo';
  const stack = [...(state.hist[from][by] ?? [])];
  while (stack.length) {
    const top = stack.pop() as HistoryStep;
    const doc = applyOp(state.doc, top.inv);
    if (doc === state.doc) continue;
    const back = inverseOf(state.doc, top.inv);
    const out = append(state, by, cid, top.inv, doc);
    const other = back ? push(state.hist[to][by], { op: top.inv, inv: back }) : state.hist[to][by] ?? [];
    const hist = { ...state.hist, [from]: { ...state.hist[from], [by]: stack }, [to]: { ...state.hist[to], [by]: other } };
    return { state: { ...out.state, hist: hist as BoardState['hist'] }, entry: out.entry };
  }
  return null;
}

export const undo = (state: BoardState, by: string, cid: string) => step(state, by, cid, 'undo');
export const redo = (state: BoardState, by: string, cid: string) => step(state, by, cid, 'redo');

/** How many steps `by` can undo and redo, for the buttons. */
export const historyOf = (state: BoardState, by: string): { undo: number; redo: number } => ({ undo: state.hist.undo[by]?.length ?? 0, redo: state.hist.redo[by]?.length ?? 0 });

/** Log entries after `seq`, or null when the log no longer reaches back that far (the client then takes the snapshot). */
export function since(state: BoardState, seq: number): LogEntry[] | null {
  if (seq >= state.seq) return [];
  const first = state.log[0]?.seq ?? state.seq + 1;
  if (seq + 1 < first) return null;
  return state.log.filter((e) => e.seq > seq);
}

/** A stored value read back, with anything missing filled in. */
export function readBoardState(raw: unknown): BoardState {
  const empty = emptyState();
  if (!raw || typeof raw !== 'object') return empty;
  const s = raw as Partial<BoardState>;
  const doc = s.doc && Array.isArray(s.doc.pages) && s.doc.pages.length ? { ...empty.doc, ...s.doc } : empty.doc;
  return {
    doc,
    seq: typeof s.seq === 'number' ? s.seq : 0,
    log: Array.isArray(s.log) ? s.log : [],
    hist: s.hist && typeof s.hist === 'object' ? { undo: s.hist.undo ?? {}, redo: s.hist.redo ?? {} } : empty.hist,
  };
}

/** Whether anything was drawn: an untouched board is not saved or listed. */
export const hasDrawing = (doc: BoardDoc): boolean => doc.pages.some((p) => p.items.length > 0);
