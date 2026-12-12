// Pure check of what is recorded of each person (../recordSelection.ts, rec-selective-mixminus).
//   run (from backend/):  npx tsx src/utils/__checks__/record-selection.check.ts
import { applySelect, backupExcluded, changesOf, coversAll, leavesOut, leftOutSpans, mergeSpans, noBackupFor, readSelectChange, recordedLine, rowsOf, skipFor, skipOf, sourceOfStream, streamPlan } from '../recordSelection';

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


const noBackup = noBackupFor({ takeId: 'rec-1', skip: [{ userId: A, sources: ['screen'] }, { userId: B, sources: ['camera'] }] }, 'rec-1');
check(!noBackup.has(A) && noBackup.has(B), 'no backup copy for someone whose camera or mic is left out; a left-out screen keeps it', [...noBackup]);
check(noBackupFor({ takeId: 'rec-1', skip: [{ userId: B, sources: ['mic'] }] }, 'rec-9').size === 0, 'another take is not held to it');

// What is kept at assembly (streamPlan): enforced from the take's stamp, never from uploads.
const T = 'rec-1';
const plan = (stamp: Parameters<typeof streamPlan>[0]['stamp'], userId: string, stream: string, ownerId = 'h'.repeat(24)) => streamPlan({ stamp, userId, ownerId, stream });
const camOut = { takeId: T, skip: [{ userId: A, sources: ['camera'] }] };
check(plan(camOut, A, 'camera').dropVideo && !plan(camOut, A, 'camera').skip && !plan(camOut, A, 'camera').dropAudio, 'camera left out all take: the camera stream keeps only its sound (the mic)');
check(plan(camOut, A, 'phone').dropVideo, 'the phone used as a camera counts as the camera');
check(!!plan(camOut, A, 'screen').skip === false && !plan(camOut, B, 'camera').dropVideo, 'their screen and someone else are untouched');
const micOut = { takeId: T, skip: [{ userId: A, sources: ['mic'] }] };
check(!!plan(micOut, A, 'audio').skip && !!plan(micOut, A, 'wav').skip, 'a mic left out all take yields no mic stream');
check(plan(micOut, A, 'camera').dropAudio && !plan(micOut, A, 'camera').dropVideo, 'a mic left out: the camera keeps its picture and no sound');
check(plan(micOut, A, 'screen').dropAudio && plan(micOut, A, 'phone').dropAudio, 'a mic left out: screen and phone keep no sound either');
const scrOut = { takeId: T, skip: [{ userId: A, sources: ['screen'] }] };
check(!!plan(scrOut, A, 'screen').skip, 'a screen left out: no screen stream at all (its sound is the screen)');
check(!!plan({ takeId: T, skip: [{ userId: A, sources: ['camera', 'mic'] }] }, A, 'camera').skip, 'camera and mic left out: the camera stream is not assembled');
check(plan(camOut, A, 'audio').dropVideo && !plan(camOut, A, 'audio').skip, 'a mic stream never keeps a picture (a camera sent as audio)');
check(!!plan(null, A, 'music').skip && plan(null, 'h'.repeat(24), 'music').dropVideo, 'music: the session owner only, sound only');
check(!plan(null, A, 'camera').skip && !plan(null, A, 'camera').blankVideo.length && !leavesOut(plan(null, A, 'camera')), 'no stamp, nothing left out: as before');

// Left out during the take: cut from that moment, let back in later.
const mid = { takeId: T, skip: [], changes: [
  { atMs: 5000, userId: A, source: 'camera', recorded: false },
  { atMs: 9000, userId: A, source: 'camera', recorded: true },
  { atMs: 12000, userId: A, source: 'mic', recorded: false },
  { atMs: 3000, userId: B, source: 'mic', recorded: false },
  { atMs: -5, userId: A, source: 'camera', recorded: false },
  { atMs: 1000, userId: 'not-an-id', source: 'camera', recorded: false },
] };
check(JSON.stringify(leftOutSpans(mid, A, 'camera')) === '[[5,9]]', 'leaving someone out mid-take cuts them from that moment until they are let back in', leftOutSpans(mid, A, 'camera'));
check(JSON.stringify(leftOutSpans(mid, A, 'mic')) === '[[12,null]]', 'left out to the end of the take (open end)', leftOutSpans(mid, A, 'mic'));
const midPlan = plan(mid, A, 'camera');
check(JSON.stringify(midPlan.blankVideo) === '[[5,9]]' && JSON.stringify(midPlan.muteAudio) === '[[12,null]]' && !midPlan.dropVideo && !midPlan.dropAudio && leavesOut(midPlan), 'the camera stream: black 5-9 s, silent from 12 s', midPlan);
check(JSON.stringify(plan(mid, A, 'screen').muteAudio) === '[[12,null]]' && !plan(mid, A, 'screen').blankVideo.length, 'their screen: silent where the mic is out, its picture untouched (only the camera was out)', plan(mid, A, 'screen'));
check(changesOf(mid.changes).length === 4, 'damaged changes (negative time, bad id) are dropped');
const backAtStart = { takeId: T, skip: [{ userId: A, sources: ['camera'] }], changes: [{ atMs: 4000, userId: A, source: 'camera', recorded: true }] };
check(JSON.stringify(leftOutSpans(backAtStart, A, 'camera')) === '[[0,4]]' && !plan(backAtStart, A, 'camera').dropVideo, 'left out at the start and let back in: black only until then');
check(coversAll([[0, 5], [5, Infinity]]) && !coversAll([[0, 5], [6, Infinity]]) && JSON.stringify(mergeSpans([[3, 4], [0, 2], [1, 3.5]])) === '[[0,4]]', 'span joining');
const ex = backupExcluded(mid);
check(ex.has(A) && ex.has(B) && backupExcluded({ takeId: T, skip: [{ userId: B, sources: ['screen'] }] }).size === 0, 'no backup copy is used for anyone whose camera or mic was ever left out; a screen alone keeps it');

check(recordedLine([]) === 'Your camera, screen and microphone are recorded.', 'nothing left out');
check(recordedLine(['screen']) === 'Recorded: your camera and microphone. Not recorded: your screen.', recordedLine(['screen']));
check(recordedLine(['camera', 'screen']) === 'Recorded: your microphone. Not recorded: your camera and screen.', recordedLine(['camera', 'screen']));
check(/Nothing of yours/.test(recordedLine(['camera', 'screen', 'mic'])), 'everything left out');

process.stdout.write(`record-selection: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
