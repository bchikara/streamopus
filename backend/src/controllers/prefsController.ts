import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { isShortcutSet } from '../utils/shortcutPrefs';
import { getShortcuts, putShortcuts, ShortcutRefusal } from '../services/shortcuts/shortcuts';
import { addEntry, dismiss, markSeen, readEntry, removeEntry, staffEntries, whatsNewFor } from '../services/whatsNew/entries';

/**
 * A person's own settings that follow them across devices (routes/prefsRoutes.ts):
 * keyboard shortcuts (`/api/prefs/shortcuts`) and What's new (`/api/whats-new`),
 * plus the staff side of What's new (`/api/admin/whats-new`, routes/adminRoutes.ts,
 * behind protect + requireStaff, every change audited).
 */

const me = (req: Request): string => req.user!.userId;

function fail(res: Response, what: string, error: unknown): void {
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
}

/** GET /api/prefs/shortcuts -> {shortcuts: {editor, studio}} (null = the defaults). */
export const getShortcutPrefs = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, shortcuts: await getShortcuts(me(req)) }); } catch (error) { fail(res, 'load shortcuts', error); }
};

/** PUT /api/prefs/shortcuts/:set {prefs} (prefs null = back to the defaults). */
export const putShortcutPrefs = async (req: Request, res: Response): Promise<void> => {
  const set = req.params.set;
  if (!isShortcutSet(set)) { res.status(404).json({ success: false, message: 'Unknown shortcut set.' }); return; }
  try {
    const body = (req.body ?? {}) as { prefs?: unknown };
    res.json({ success: true, shortcuts: await putShortcuts(me(req), set, body.prefs === undefined ? undefined : body.prefs) });
  } catch (error) {
    if (error instanceof ShortcutRefusal) { res.status(400).json({ success: false, code: 'shortcut', message: error.message }); return; }
    fail(res, 'save shortcuts', error);
  }
};

/** GET /api/whats-new -> {entries, unread, seenAt}. */
export const getWhatsNew = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, ...(await whatsNewFor(me(req))) }); } catch (error) { fail(res, 'load whats new', error); }
};

/** POST /api/whats-new/seen: the panel was opened. */
export const postWhatsNewSeen = async (req: Request, res: Response): Promise<void> => {
  try { await markSeen(me(req)); res.json({ success: true, ...(await whatsNewFor(me(req))) }); } catch (error) { fail(res, 'mark whats new seen', error); }
};

/** POST /api/whats-new/:id/dismiss */
export const postWhatsNewDismiss = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!(await dismiss(me(req), String(req.params.id)))) { res.status(404).json({ success: false, message: 'That entry is not there any more.' }); return; }
    res.json({ success: true, ...(await whatsNewFor(me(req))) });
  } catch (error) { fail(res, 'dismiss whats new', error); }
};

/** GET /api/admin/whats-new (staff). */
export const getStaffWhatsNew = async (_req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, entries: await staffEntries() }); } catch (error) { fail(res, 'list whats new', error); }
};

/** POST /api/admin/whats-new {title, body, link?} (staff, audited). */
export const postStaffWhatsNew = async (req: Request, res: Response): Promise<void> => {
  const input = readEntry(req.body);
  if (typeof input === 'string') { res.status(400).json({ success: false, message: input }); return; }
  try { res.status(201).json({ success: true, entry: await addEntry(me(req), input) }); } catch (error) { fail(res, 'add whats new', error); }
};

/** DELETE /api/admin/whats-new/:id (staff, audited). */
export const deleteStaffWhatsNew = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!(await removeEntry(me(req), String(req.params.id)))) { res.status(404).json({ success: false, message: 'That entry is not there any more.' }); return; }
    res.json({ success: true });
  } catch (error) { fail(res, 'remove whats new', error); }
};
