import mongoose from 'mongoose';
import { ShowPack, ShowPackVersion } from '../../models/ShowPack';
import { deleteObject, listKeys } from '../r2Service';
import { logger } from '../../utils/logger';
import { GRACE_MS, PACK_KEY as KEY, orphanKeys } from '../../utils/packSweepRules';

/**
 * Imports that were scanned but never added (docs/THEME_PACKS.md 10.4). A
 * pending version lives an hour (`pendingUntil`; Mongo's TTL index may remove
 * the row first), and the files it stored stay in `packs/<workspace>/<sha256>`.
 * This pass, run hourly by queues/packSweepQueue.ts:
 * 1. removes pending versions past their hour that are still there (and their pack when it has no other);
 * 2. removes pack rows with no version left (a first import that was never added), so they
 *    stop counting toward the workspace's 20;
 * 3. removes stored files no version of their workspace lists any more.
 * Steps 2 and 3 leave anything younger than GRACE_MS alone, so an import that is storing its
 * files right now is never touched. Takedown rows are separate and never removed here.
 */

export interface SweepDeps { list: typeof listKeys; remove: typeof deleteObject }
const STORAGE: SweepDeps = { list: listKeys, remove: deleteObject };

export interface SweepResult { versions: number; packs: number; files: number }

async function usedHashes(workspaces: string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  for (const ws of workspaces) {
    const shas = await ShowPackVersion.distinct('files.sha256', { workspaceId: new mongoose.Types.ObjectId(ws) });
    out.set(ws, new Set(shas.map(String)));
  }
  return out;
}

export async function sweepPackImports(now = Date.now(), deps: SweepDeps = STORAGE): Promise<SweepResult> {
  const result: SweepResult = { versions: 0, packs: 0, files: 0 };
  // Rows only: their files are no longer listed, so step 3 takes them once they are past the grace time.
  for (const v of await ShowPackVersion.find({ status: 'pending', pendingUntil: { $lt: new Date(now) } }).select('_id packId').limit(500)) {
    if ((await ShowPackVersion.deleteOne({ _id: v._id, status: 'pending' })).deletedCount) result.versions++;
    if (!(await ShowPackVersion.exists({ packId: v.packId })) && (await ShowPack.deleteOne({ _id: v.packId })).deletedCount) result.packs++;
  }
  const old = await ShowPack.find({ createdAt: { $lt: new Date(now - GRACE_MS) } }).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  for (const p of old) {
    if (await ShowPackVersion.exists({ packId: p._id })) continue;
    // Checked again in the delete, so a version added in between keeps its pack.
    const gone = await ShowPack.deleteOne({ _id: p._id, createdAt: { $lt: new Date(now - GRACE_MS) } });
    if (gone.deletedCount && !(await ShowPackVersion.exists({ packId: p._id }))) result.packs++;
  }
  const keys = (await deps.list('packs/')).filter((k) => KEY.test(k.key));
  const workspaces = [...new Set(keys.map((k) => KEY.exec(k.key)![1]))];
  for (const key of orphanKeys(keys, await usedHashes(workspaces), now)) {
    if (await deps.remove(key).catch((e: Error) => { logger.warn('Pack file not swept', { error: e.message }); return false; })) result.files++;
  }
  return result;
}
