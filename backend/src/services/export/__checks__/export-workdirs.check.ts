// Pure check of the work-folder sweep rule (../workDirs.ts): a folder with a file written recently, even
// deep inside, is kept; one untouched for an hour may go; a missing one is not "idle".
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-workdirs.check.ts

import fs from 'fs';
import os from 'os';
import path from 'path';
import { idleLongEnough, lastWriteMs, SWEEP_IDLE_MS } from '../workDirs';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; return; }
  fail++;
  process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-workdirs-check-'));
try {
  const dir = path.join(root, 'a'.repeat(24));
  fs.mkdirSync(path.join(dir, 'chunks'), { recursive: true });
  const file = path.join(dir, 'chunks', 'mixing.mp3');
  fs.writeFileSync(file, 'x');
  const old = (Date.now() - SWEEP_IDLE_MS - 60_000) / 1000;
  fs.utimesSync(dir, old, old);
  fs.utimesSync(path.join(dir, 'chunks'), old, old);

  check(!idleLongEnough(dir), 'a file written just now deep inside keeps the folder');
  fs.utimesSync(file, old, old);
  check(idleLongEnough(dir), 'a folder untouched for an hour may be swept', lastWriteMs(dir));
  check(!idleLongEnough(dir, Date.now() - SWEEP_IDLE_MS), 'at less than the idle time it stays');
  check(lastWriteMs(path.join(root, 'gone')) === 0 && !idleLongEnough(path.join(root, 'gone')), 'a missing folder is not idle');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

process.stdout.write(`${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
