// Pure check of what is recorded of each person (../recordSelection.ts, rec-selective-mixminus).
//   run (from backend/):  npx tsx src/utils/__checks__/record-selection.check.ts
import { applySelect, noBackupFor, readSelectChange, recordedLine, refusedStream, rowsOf, skipFor, skipOf, sourceOfStream } from '../recordSelection';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; return; }
  fail++;
  process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` - ${JSON.stringify(detail)}` : ''}\n`);
}

const A = 'a'.repeat(24);
const B = 'b'.repeat(24);

check(JSON.stringify(skipOf([{ userId: A, sources: ['screen', 'bogus', 'camera'] }, { userId: 'x', sources: ['mic'] }, { userId: B, sources: [] }, null, 'junk'])) === JSON.stringify({ [A]: ['camera', 'screen'] }), 'stored rows: unknown sources, bad ids and empty entries dropped, in a fixed order', skipOf([{ userId: A, sources: ['screen', 'camera'] }]));
check(JSON.stringify(skipOf('nope')) === '{}', 'damaged value is an empty selection');

check(typeof readSelectChange({ person: A, source: 'camera' }) === 'string', 'recorded must be said');
check(typeof readSelectChange({ person: 'me', source: 'camera', recorded: false }) === 'string', 'a person must be an id');
check(typeof readSelectChange({ person: A, source: 'system', recorded: false }) === 'string', 'only camera, screen or mic');
const off = readSelectChange({ person: A, source: 'screen', recorded: false });
check(typeof off !== 'string' && off.source === 'screen' && off.recorded === false, 'a change is read');

let skip = applySelect({}, { person: A, source: 'screen', recorded: false });
skip = applySelect(skip, { person: A, source: 'camera', recorded: false });
check(JSON.stringify(skip[A]) === '["camera","screen"]', 'leaving out two sources', skip);
skip = applySelect(skip, { person: A, source: 'screen', recorded: true });
check(JSON.stringify(skip[A]) === '["camera"]', 'recording one again');
skip = applySelect(skip, { person: A, source: 'camera', recorded: true });
check(!(A in skip) && rowsOf(skip).length === 0, 'nothing left out: the person is not stored');

const both = { [A]: ['screen'] as const, [B]: ['camera', 'mic'] as const } as unknown as Parameters<typeof skipFor>[0];
check(JSON.stringify(skipFor(both, A)) === JSON.stringify({ [A]: ['screen'] }), 'a guest sees only their own entry');
check(JSON.stringify(skipFor(both, 'c'.repeat(24))) === '{}', 'a guest with nothing left out sees nothing');

check(sourceOfStream('camera') === 'camera' && sourceOfStream('phone') === 'camera' && sourceOfStream('screen') === 'screen', 'pictures map to camera and screen');
check(sourceOfStream('audio') === 'mic' && sourceOfStream('wav') === 'mic' && sourceOfStream('music') === null && sourceOfStream('x') === null, 'sound maps to the mic; music is never left out');

const stamped = { takeId: 'rec-1', skip: [{ userId: A, sources: ['screen', 'mic'] }] };
check(typeof refusedStream(stamped, 'rec-1', A, 'screen') === 'string', 'a left-out screen segment is refused');
check(/microphone/.test(refusedStream(stamped, 'rec-1', A, 'audio') ?? ''), 'a left-out mic segment is refused, said in words');
check(refusedStream(stamped, 'rec-1', A, 'camera') === null, 'their camera is still taken');
check(refusedStream(stamped, 'rec-1', B, 'screen') === null, 'someone else is unaffected');
check(refusedStream(stamped, 'rec-2', A, 'screen') === null, 'another take is not held to this one');
check(refusedStream(null, 'rec-1', A, 'screen') === null && refusedStream(stamped, 'rec-1', A, 'music') === null, 'no stamp, or music: never refused');

const noBackup = noBackupFor({ takeId: 'rec-1', skip: [{ userId: A, sources: ['screen'] }, { userId: B, sources: ['camera'] }] }, 'rec-1');
check(!noBackup.has(A) && noBackup.has(B), 'no backup copy for someone whose camera or mic is left out; a left-out screen keeps it', [...noBackup]);
check(noBackupFor({ takeId: 'rec-1', skip: [{ userId: B, sources: ['mic'] }] }, 'rec-9').size === 0, 'another take is not held to it');

check(recordedLine([]) === 'Your camera, screen and microphone are recorded.', 'nothing left out');
check(recordedLine(['screen']) === 'Recorded: your camera and microphone. Not recorded: your screen.', recordedLine(['screen']));
check(recordedLine(['camera', 'screen']) === 'Recorded: your microphone. Not recorded: your camera and screen.', recordedLine(['camera', 'screen']));
check(/Nothing of yours/.test(recordedLine(['camera', 'screen', 'mic'])), 'everything left out');

process.stdout.write(`record-selection: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
