// Run: node lib/recording/__checks__/take-journal.check.mjs (bundles the journal with esbuild)
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const out = path.join(root, 'node_modules', '.cue-check', 'take-journal.mjs');
execSync(`npx --no-install esbuild lib/recording/takeJournal.ts --bundle --platform=node --format=esm --outfile="${out}" --log-level=error`, { cwd: root });
const { planResume, segmentKey, takeJournal } = await import(out);

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };
const seg = (stream, index, uploaded) => ({ key: segmentKey('t', 'u', stream, index), takeId: 't', participantId: 'u', projectId: 'p', sessionId: 's', stream, index, startOffsetMs: index * 1000, mimeType: 'video/webm', startedAt: 0, lastChunkAt: 0, uploaded });

const p1 = planResume([seg('camera', 0, true), seg('camera', 1, false), seg('camera', 2, false)]);
ok('numbering continues after every segment on record', p1.camera?.next === 3, p1);
ok('only segments not yet uploaded are re-sent', p1.camera?.pending.map((s) => s.index).join() === '1,2', p1.camera?.pending);
const p2 = planResume([seg('camera', 0, true), seg('camera', 2, false)]);
ok('a gap in the record means the numbering cannot be trusted (no plan)', p2.camera === undefined, p2);
const p3 = planResume([seg('audio', 0, false), seg('camera', 0, true)]);
ok('each stream is planned on its own', p3.audio?.next === 1 && p3.camera?.next === 1 && p3.camera.pending.length === 0, p3);
ok('nothing on record: no plan', Object.keys(planResume([])).length === 0);
ok('keys are unique per take, person, stream and index', segmentKey('t', 'u', 'camera', 1) !== segmentKey('t', 'u', 'camera', 2) && segmentKey('t', 'u', 'camera', 1) !== segmentKey('t', 'v', 'camera', 1));
ok('without IndexedDB everything fails soft', (await takeJournal.available()) === false && (await takeJournal.segmentsOf('t', 'u')).length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
