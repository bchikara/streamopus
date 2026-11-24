import { logger } from '@/lib/logger';
import type { TakePlan } from '@/lib/edit/voiceover';

/**
 * A voiceover take kept in the browser while it records and uploads, so a
 * take interrupted by leaving the page, a crash or a failed upload is not
 * lost: every second of sound is written to IndexedDB as it is made (the
 * studio's crash journal, lib/recording/takeJournal.ts, does the same for
 * takes). When the take is in the edit it is deleted. Next time the editor
 * opens, a take left here is offered back ("Add it" or "Discard").
 * Everything fails soft: without IndexedDB recording works, it just does not
 * survive leaving the page.
 */

export interface JournalTake {
  id: string; editId: string; name: string; plan: TakePlan; mime: string; startedAt: number;
  /** Seconds to skip at the start of the file (lib/edit/voiceover.ts leadOf); 0 until measured. */
  lead: number;
  /** The row a retake replaces. */
  retakeOf?: string;
}

const DB = 'cue-voiceover-journal';
const TAKES = 'takes';
const CHUNKS = 'chunks';
let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (opening) return opening;
  opening = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') { resolve(null); return; }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(TAKES, { keyPath: 'id' }).createIndex('edit', 'editId');
      req.result.createObjectStore(CHUNKS, { keyPath: ['take', 'seq'] }).createIndex('take', 'take');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { logger.warn('voiceover: no IndexedDB; takes will not survive leaving the page'); resolve(null); };
  });
  return opening;
}

function run<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then((db) => new Promise<T | undefined>((resolve) => {
    if (!db) { resolve(undefined); return; }
    try {
      const tx = db.transaction(stores, mode);
      const req = work(tx);
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => resolve(undefined);
      tx.onabort = () => resolve(undefined);
    } catch { resolve(undefined); }
  }));
}

export const voiceJournal = {
  begin: (take: JournalTake) => run([TAKES], 'readwrite', (tx) => { tx.objectStore(TAKES).put(take); }),
  update: (id: string, patch: Partial<JournalTake>) => run([TAKES], 'readwrite', (tx) => {
    const store = tx.objectStore(TAKES);
    const req = store.get(id);
    req.onsuccess = () => { if (req.result) store.put({ ...(req.result as JournalTake), ...patch }); };
  }),
  add: (id: string, seq: number, blob: Blob) => run([CHUNKS], 'readwrite', (tx) => { tx.objectStore(CHUNKS).put({ take: id, seq, blob }); }),
  /** Forgets a take and its sound. */
  finish: (id: string) => run([TAKES, CHUNKS], 'readwrite', (tx) => {
    tx.objectStore(TAKES).delete(id);
    const chunks = tx.objectStore(CHUNKS);
    const req = chunks.index('take').openKeyCursor(IDBKeyRange.only(id));
    req.onsuccess = () => { const c = req.result; if (c) { chunks.delete(c.primaryKey); c.continue(); } };
  }),
  /** A take of this edit left in the browser, with its sound so far. */
  async find(editId: string): Promise<{ take: JournalTake; blob: Blob } | null> {
    const takes = await run<JournalTake[]>([TAKES], 'readonly', (tx) => tx.objectStore(TAKES).index('edit').getAll(IDBKeyRange.only(editId)));
    const take = (takes ?? []).sort((a, b) => b.startedAt - a.startedAt)[0];
    if (!take) return null;
    const chunks = await run<Array<{ seq: number; blob: Blob }>>([CHUNKS], 'readonly', (tx) => tx.objectStore(CHUNKS).index('take').getAll(IDBKeyRange.only(take.id)));
    const parts = (chunks ?? []).sort((a, b) => a.seq - b.seq).map((c) => c.blob);
    if (parts.length === 0) { await voiceJournal.finish(take.id); return null; }
    return { take, blob: new Blob(parts, { type: take.mime }) };
  },
};
