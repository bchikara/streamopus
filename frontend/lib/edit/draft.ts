import type { EditDoc } from './doc';

/**
 * The last line of defence against lost work: every change is also kept in
 * this browser until the server has it. If the page goes away before a save
 * lands (a crash, a closed laptop, a document too large to send while the tab
 * closes), the next time the edit is opened here it offers the kept version
 * back ("Restore unsaved changes"). Figma and Google Docs keep unsynced
 * changes the same way. Only this browser ever reads it.
 */

export interface Draft {
  /** The saved revision the changes were made on. */
  rev: number;
  /** When the last change was made (ms). */
  at: number;
  name: string;
  doc: EditDoc;
}

const key = (editId: string) => `cue-edit-draft:${editId}`;
const sentKey = (editId: string) => `cue-edit-draft-sent:${editId}`;

/** Keeps the unsaved version. Returns false when the browser would not store it (private window, storage full). */
export function keepDraft(editId: string, draft: Draft): boolean {
  try {
    window.localStorage.setItem(key(editId), JSON.stringify(draft));
    window.localStorage.removeItem(sentKey(editId));
    return true;
  } catch {
    return false;
  }
}

/** Notes the save that is carrying the kept version to the server, so its arrival can be recognised later. */
export function noteDraftSent(editId: string, saveId: string): void {
  try { if (window.localStorage.getItem(key(editId)) !== null) window.localStorage.setItem(sentKey(editId), saveId); } catch { /* nothing kept, nothing to note */ }
}

export function clearDraft(editId: string): void {
  try { window.localStorage.removeItem(key(editId)); window.localStorage.removeItem(sentKey(editId)); } catch { /* nothing was kept */ }
}

function isDraft(v: unknown): v is Draft {
  if (!v || typeof v !== 'object') return false;
  const d = v as Partial<Draft>;
  return typeof d.rev === 'number' && typeof d.at === 'number' && typeof d.name === 'string' && Boolean(d.doc) && Array.isArray(d.doc?.clips) && d.doc.clips.length > 0;
}

/** The value as text with its keys in order, so two documents with the same content compare equal. */
function plain(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : v));
}

export interface KeptDraft extends Draft { /** The save that was carrying it when the page went away, if one was sent. */ sentAs: string }

/**
 * The unsaved version kept for this edit, when the server does not have it:
 * null when nothing was kept, when the save that carried it did arrive
 * (`stored.lastSave`), or when the server's copy is the same anyway.
 */
export function unsavedDraft(editId: string, stored: { name: string; doc: EditDoc; lastSave?: string }): KeptDraft | null {
  try {
    const text = window.localStorage.getItem(key(editId));
    if (text === null) return null;
    const draft: unknown = JSON.parse(text);
    const sentAs = window.localStorage.getItem(sentKey(editId)) ?? '';
    const landed = sentAs !== '' && sentAs === stored.lastSave;
    if (!isDraft(draft) || landed || (draft.name === stored.name && plain(draft.doc) === plain(stored.doc))) { clearDraft(editId); return null; }
    return { ...draft, sentAs };
  } catch {
    return null;
  }
}
