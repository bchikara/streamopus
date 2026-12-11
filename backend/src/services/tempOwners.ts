import fs from 'fs';
import os from 'os';
import path from 'path';
import { idleLongEnough } from './export/workDirs';
import { logger } from '../utils/logger';

/**
 * Temp files a queued job still needs, for the temp sweeps (r2Service `cleanupOldTempFiles`).
 *
 * A sweep that goes by age alone removed the audio of a transcription job between a timed-out
 * attempt and its retry ("Audio file not found", 2026-12-11). Queues whose jobs keep files across
 * attempts register an owner here: `inUse` lists every path (file or folder) a job that is still
 * waiting, delayed or running needs, and `folderPrefix` names the job folders the owner makes in the
 * machine's temp folder. The sweep keeps anything in use; a job folder is removed only when no job of
 * this server needs it and nothing in it was written for an hour (export/workDirs.ts), since another
 * Cue process on the same machine (a second stack with its own Redis) may be using it.
 */
export interface TempOwner {
  name: string;
  /** Folders under os.tmpdir() whose names start with this are this owner's job folders. */
  folderPrefix?: string;
  /** Absolute paths that pending jobs still need. Throws when it cannot tell (then nothing is swept). */
  inUse(): Promise<string[]>;
}

const owners = new Map<string, TempOwner>();

export function registerTempOwner(owner: TempOwner): void {
  owners.set(owner.name, owner);
}

/** Every path pending jobs need, or null when an owner cannot tell: a sweep must then keep everything. */
export async function pathsInUse(): Promise<Set<string> | null> {
  const all = new Set<string>();
  for (const owner of owners.values()) {
    try {
      for (const p of await owner.inUse()) all.add(path.resolve(p));
    } catch (error) {
      logger.warn('Temp sweep skipped: pending jobs could not be read', { owner: owner.name, error: (error as Error).message });
      return null;
    }
  }
  return all;
}

/** True when `file` is a path in use or inside a folder in use. */
export function isInUse(file: string, inUse: ReadonlySet<string>): boolean {
  const at = path.resolve(file);
  for (const p of inUse) if (at === p || at.startsWith(`${p}${path.sep}`)) return true;
  return false;
}

/** Removes the owners' job folders that no pending job needs and that sat untouched for an hour. */
export function sweepJobFolders(inUse: ReadonlySet<string>, now = Date.now(), root = os.tmpdir()): number {
  const prefixes = [...owners.values()].map((o) => o.folderPrefix).filter((p): p is string => Boolean(p));
  if (prefixes.length === 0) return 0;
  let names: string[] = [];
  try { names = fs.readdirSync(root); } catch { return 0; }
  let removed = 0;
  for (const name of names) {
    if (!prefixes.some((p) => name.startsWith(p))) continue;
    const dir = path.join(root, name);
    if (isInUse(dir, inUse) || !idleLongEnough(dir, now)) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    removed++;
  }
  return removed;
}
