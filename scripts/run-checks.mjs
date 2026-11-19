#!/usr/bin/env node
// Runs every __checks__ file in the repo (the project's unit-level checks) and
// prints one line per check. Exit code 1 if any fails.
//
//   node scripts/run-checks.mjs            checks that need nothing running
//   node scripts/run-checks.mjs --services also the ones needing Mongo + Redis
//   node scripts/run-checks.mjs --r2       also the one that uploads to R2
//                                          (needs Mongo, Redis and R2 keys; locally
//                                          stop the dev backend first: it shares
//                                          the job queues)
//
// A new check file must be listed here, or this script fails loudly so a check
// can never silently stop running.
import { execSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STRIP = ['--experimental-strip-types', '--no-warnings'];

/** cwd, command, args, and what it needs running: 'db' (Mongo + Redis) or 'r2' (also R2 keys). */
const CHECKS = [
  ['frontend', 'node', ['components/tape/library/__checks__/chapterText.check.mjs']],
  ['frontend', 'node', ['hooks/__checks__/local-devices.check.mjs']],
  ['frontend', 'node', ['hooks/__checks__/voice-follow.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/clips/__checks__/adjust.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/doc.check.mjs']],
  ['frontend', 'node', ['lib/recording/__checks__/segmented-take.check.mjs']],
  ['frontend', 'node', ['lib/recording/__checks__/take-journal.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/recording/__checks__/take-origin.check.mjs']],
  ['frontend', 'node', ['lib/stage/__checks__/brand.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/layout.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/people.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/scene.check.mjs']],
  ['frontend', 'node', ['lib/stage/__checks__/templates.check.mjs']],
  ['frontend', 'node', ['lib/stage/__checks__/vertical.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/green-room.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/routing.check.mjs']],
  ['backend', 'node', ['src/services/__checks__/take-stitch.check.mjs']],
  ['backend', 'node', ['src/services/__checks__/clip-render.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/clip-adjust.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/clip-detection.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/chapters.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/clip-marks.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/edit-schema.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/peaks.check.ts']],
  ['backend', 'npx', ['tsx', 'src/controllers/__checks__/clip-render-enqueue.check.ts'], 'db'],
  ['backend', 'npx', ['tsx', 'src/queues/__checks__/audio-only-take.check.ts'], 'r2'],
  ['backend', 'npx', ['tsx', 'src/queues/__checks__/take-assembly.check.ts'], 'r2'],
];

const withR2 = process.argv.includes('--r2');
const withServices = withR2 || process.argv.includes('--services');
const ok0 = (r) => r.status === 0;

// Every check file on disk must be listed above.
const onDisk = execSync("git ls-files '*__checks__/*.check.*'", { cwd: root }).toString().trim().split('\n').filter(Boolean);
const listed = new Set(CHECKS.map(([dir, , args]) => path.join(dir, args[args.length - 1])));
const missing = onDisk.filter((f) => !listed.has(f));
if (missing.length) {
  console.error(`Not in scripts/run-checks.mjs, add them:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}

let failed = 0;
let skipped = 0;
for (const [dir, cmd, args, needs] of CHECKS) {
  const name = path.join(dir, args[args.length - 1]);
  if (needs === 'db' && !withServices) { skipped++; console.log(`skip  ${name} (needs Mongo + Redis: --services)`); continue; }
  if (needs === 'r2' && !withR2) { skipped++; console.log(`skip  ${name} (needs Mongo, Redis and R2 keys: --r2)`); continue; }
  const started = Date.now();
  const r = spawnSync(cmd, args, { cwd: path.join(root, dir), encoding: 'utf8', env: process.env });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  const lines = out.split('\n').reverse();
  const summary = lines.find((l) => /\d+ passed|ALL PASS/i.test(l)) ?? (ok0(r) ? '' : lines[0] ?? '');
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}  ${summary.trim()}  (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  if (!ok) console.log(out.split('\n').slice(-25).map((l) => `      ${l}`).join('\n'));
}
console.log(`\n${CHECKS.length - failed - skipped} passed, ${failed} failed, ${skipped} skipped`);
process.exit(failed ? 1 : 0);
