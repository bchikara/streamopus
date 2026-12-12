// Pure check of what is recorded of each person (../recordSelection.ts, rec-selective-mixminus).
//   run (from backend/):  npx tsx src/utils/__checks__/record-selection.check.ts
import { applySelect, assemblyRule, LATE_UPLOAD_GRACE_MS, RESUME_WINDOW_MS, resumeRefusal, micLeftOut, NEEDS_ANCHOR, segmentRefusal, noBackupFor, readSelectChange, recordedLine, refusedStream, rowsOf, skipFor, skipOf, sourceOfStream } from '../recordSelection';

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

// Take ids are checked against the session's takes (security review 2026-12-11).
const history = [{ takeId: 'rec-1', skip: [{ userId: A, sources: ['camera', 'mic'] }] }, { takeId: 'rec-2', skip: [] }];
const seg = (over: Partial<Parameters<typeof segmentRefusal>[0]>) => segmentRefusal({ history, current: [], isHost: false, takeId: 'rec-1', userId: A, stream: 'camera', now: 0, ...over });
check(typeof seg({}) === 'string', 'a left-out camera of a known take is refused');
check(typeof seg({ takeId: 'rec-made-up' }) === 'string', 'a mismatched (made-up) take id is refused for a guest');
check(typeof seg({ takeId: 'rec-made-up', history: [], current: [{ userId: A, sources: ['camera'] }] }) === 'string', 'no takes yet but left out now: a made-up take id is refused');
check(typeof seg({ takeId: 'rec-made-up', history: [], current: [] }) === 'string', 'a take the session never stamped is refused, even with no takes and nothing left out (round 4)');
check(seg({ takeId: 'rec-2' }) === null, 'a later take with nothing left out is accepted');
check(seg({ takeId: 'rec-1', stream: 'screen' }) === null, 'their screen in that take is accepted');
check(seg({ takeId: 'rec-early', isHost: true, stream: 'screen' }) === null, 'the host starting a moment before the stamp is accepted');
// Take substitution (security review 2026-12-11): someone left out now cannot use an older take.
const T = 10_000_000;
const h2 = [
  { takeId: 'rec-old', skip: [], endedAt: T - LATE_UPLOAD_GRACE_MS - 10 * 60_000 },
  { takeId: 'rec-just', skip: [], endedAt: T - 60_000 },
  { takeId: 'rec-late', skip: [], endedAt: T - LATE_UPLOAD_GRACE_MS - 1000 },
  { takeId: 'rec-new', skip: [{ userId: A, sources: ['camera'] }] },
];
const now2 = { history: h2, current: [{ userId: A, sources: ['camera'] }], activeTakeId: 'rec-new', now: T };
check(typeof seg({ ...now2, takeId: 'rec-old' }) === 'string', 'left out now: an old take outside the grace window is refused');
check(typeof seg({ ...now2, takeId: 'rec-late' }) === 'string', 'left out now: a take that ended just past the grace window is refused');
check(seg({ ...now2, takeId: 'rec-just' }) === NEEDS_ANCHOR, 'left out now: a take that just ended needs an earlier upload of theirs to it');
check(typeof seg({ ...now2, takeId: 'rec-new' }) === 'string' && seg({ ...now2, takeId: 'rec-new', stream: 'audio' }) === null, 'the running take: the left-out camera refused, the mic accepted');
check(seg({ ...now2, userId: B, takeId: 'rec-old' }) === null, 'someone not left out may still finish an old take (late uploads after an outage)');
check(seg({ ...now2, current: [], activeTakeId: null, takeId: 'rec-old' }) === 'That take is not running in this session.', 'left out in the newest take (even after the selection is cleared): old takes refused');

// Music is the host's only; assembly follows the take's stamp, not what the browser declared.
check(typeof seg({ ...now2, userId: B, takeId: 'rec-new', stream: 'music' }) === 'string', 'a guest can never send a stream called music');
check(seg({ ...now2, isHost: true, userId: B, takeId: 'rec-new', stream: 'music' }) === null, 'the host may');
const stampT = { takeId: 'T', skip: [{ userId: A, sources: ['camera', 'mic'] }, { userId: B, sources: ['screen'] }] };
const rule = (userId: string, stream: string, ownerId = 'h') => assemblyRule({ stamp: stampT, takeId: 'T', userId, ownerId, stream });
check(!!rule(A, 'camera').skip && !!rule(A, 'audio').skip && !!rule(B, 'screen').skip, 'assembly skips a left-out source whatever reached storage');
check(!!rule(A, 'music').skip && rule('h', 'music', 'h').skip === null && rule('h', 'music', 'h').dropVideo, 'music: the host only, sound only');
check(rule(B, 'audio').dropVideo && rule(B, 'wav').dropVideo && !rule(B, 'camera').dropVideo, 'mic streams keep no picture (a camera sent as audio is not kept as video)');
const micOnlyOut = { takeId: 'T', skip: [{ userId: A, sources: ['mic'] }] };
const r2 = (stream: string) => assemblyRule({ stamp: micOnlyOut, takeId: 'T', userId: A, ownerId: 'h', stream });
check(r2('camera').dropAudio && r2('phone').dropAudio && r2('screen').dropAudio && !!r2('audio').skip, 'mic left out: camera, phone and screen keep their picture without sound');
check(assemblyRule({ stamp: null, takeId: 'T', userId: A, ownerId: 'h', stream: 'camera' }).skip === null, 'no stamp (an older take): assembled as before');

// Round 5: resuming an upload that started in time is allowed for a day; nothing new starts late.
const ended = { takeId: 'T', skip: [{ userId: A, sources: ['camera'] }], endedAt: T };
const resume = (over: Partial<Parameters<typeof resumeRefusal>[0]>) => resumeRefusal({ stamp: ended, current: [], isHost: false, userId: A, createdAt: T - 5000, now: T + 2 * 3600_000, ...over });
check(resume({}) === null, 'resuming a pre-end upload 2 hours later is accepted');
check(typeof resume({ now: T + RESUME_WINDOW_MS + 1000 }) === 'string', 'resuming after the resume window is refused');
check(typeof resume({ createdAt: T + LATE_UPLOAD_GRACE_MS + 1000 }) === 'string', 'an upload started after the grace cannot be resumed');
check(resume({ createdAt: T + 30_000, now: T + 10 * 60_000 }) === null && typeof resume({ createdAt: T + 30_000, now: T + 2 * 3600_000 }) === 'string', 'an upload started in the grace after the end resumes for half an hour, not a day');
check(typeof resumeRefusal({ stamp: { takeId: 'old', skip: [], endedAt: T }, history: [{ takeId: 'old', skip: [], endedAt: T }, { takeId: 'newest', skip: [{ userId: A, sources: ['mic'] }] }], current: [], isHost: false, userId: A, createdAt: T - 5000, now: T + RESUME_WINDOW_MS + 1000 }) === 'string', 'left out only in the newest take (selection cleared): still held to the window');
check(resume({ userId: B, now: T + RESUME_WINDOW_MS * 3 }) === null && resume({ isHost: true, now: T + RESUME_WINDOW_MS * 3 }) === null, 'someone not left out, and the host, are not held to it');
check(typeof seg({ ...now2, takeId: 'rec-ten', history: [...h2, { takeId: 'rec-ten', skip: [], endedAt: T - 10 * 60_000, people: [A] }] }) === 'string', 'a new segment 10 minutes after the end is refused, even for someone who was in it');

check(micLeftOut(history, 'rec-1', A) && !micLeftOut(history, 'rec-2', A) && !micLeftOut(history, 'rec-1', B) && !micLeftOut(history, 'rec-x', A), 'mic left out is per take and person');

check(recordedLine([]) === 'Your camera, screen and microphone are recorded.', 'nothing left out');
check(recordedLine(['screen']) === 'Recorded: your camera and microphone. Not recorded: your screen.', recordedLine(['screen']));
check(recordedLine(['camera', 'screen']) === 'Recorded: your microphone. Not recorded: your camera and screen.', recordedLine(['camera', 'screen']));
check(/Nothing of yours/.test(recordedLine(['camera', 'screen', 'mic'])), 'everything left out');

process.stdout.write(`record-selection: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
