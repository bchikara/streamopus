import mongoose from 'mongoose';
import { UserPrefs } from '../../models/UserPrefs';
import { readKeyPrefs, storedKeyPrefs, SHORTCUT_SETS, type ShortcutSet, type StoredKeyPrefs } from '../../utils/shortcutPrefs';

/**
 * The person's keyboard shortcuts, kept on the account so they follow them
 * to every device (Settings > Keyboard shortcuts, the editor's sheet, the
 * studio). REST in controllers/prefsController.ts.
 */

export type ShortcutsView = Record<ShortcutSet, StoredKeyPrefs | null>;

const oid = (id: string) => new mongoose.Types.ObjectId(id);

export async function getShortcuts(userId: string): Promise<ShortcutsView> {
  const row = await UserPrefs.findOne({ userId: oid(userId) }).select('shortcuts').lean<{ shortcuts?: Record<string, unknown> }>();
  const out = {} as ShortcutsView;
  for (const set of SHORTCUT_SETS) out[set] = storedKeyPrefs(row?.shortcuts?.[set]);
  return out;
}

export class ShortcutRefusal extends Error {}

/** Replaces one set's preferences; `null` puts the set back to its defaults. */
export async function putShortcuts(userId: string, set: ShortcutSet, raw: unknown): Promise<ShortcutsView> {
  if (raw === null) {
    await UserPrefs.updateOne({ userId: oid(userId) }, { $unset: { [`shortcuts.${set}`]: 1 } });
    return getShortcuts(userId);
  }
  const prefs = readKeyPrefs(raw);
  if (typeof prefs === 'string') throw new ShortcutRefusal(prefs);
  await UserPrefs.updateOne({ userId: oid(userId) }, { $set: { [`shortcuts.${set}`]: prefs } }, { upsert: true });
  return getShortcuts(userId);
}
