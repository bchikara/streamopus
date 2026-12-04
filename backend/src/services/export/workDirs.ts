import fs from 'fs';
import path from 'path';

/**
 * How long a work folder must sit untouched before the sweep may remove it. Work folders live in
 * the machine's shared temp folder, so the sweep also sees the folders of other Cue processes on the
 * same machine (a second stack with its own database, as test stacks run). Such a folder is not in
 * this process's database and was removed mid-render ("Error opening input file .../mixing.mp3").
 * A folder still being written is never this old; one left by a crash is removed an hour later.
 */
export const SWEEP_IDLE_MS = 60 * 60 * 1000;

/** The newest change time in a folder and everything in it (ms since epoch), 0 when it is gone. */
export function lastWriteMs(dir: string): number {
  let newest = 0;
  const walk = (at: string): void => {
    let stat: fs.Stats;
    try { stat = fs.statSync(at); } catch { return; }
    newest = Math.max(newest, stat.mtimeMs);
    if (!stat.isDirectory()) return;
    let names: string[] = [];
    try { names = fs.readdirSync(at); } catch { return; }
    for (const name of names) walk(path.join(at, name));
  };
  walk(dir);
  return newest;
}

/** True when the sweep may remove this folder: nothing in it was written for SWEEP_IDLE_MS. */
export function idleLongEnough(dir: string, now = Date.now()): boolean {
  const last = lastWriteMs(dir);
  return last > 0 && now - last >= SWEEP_IDLE_MS;
}
