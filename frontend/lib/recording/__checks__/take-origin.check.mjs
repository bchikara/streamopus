// Run: node --experimental-strip-types lib/recording/__checks__/take-origin.check.mjs
import { takeOriginFrom } from '../takeOrigin.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };

const now = 1_000_000;
ok('same clock: the take start as sent', takeOriginFrom({ recordingStartTime: 993_000, participantJoinTime: now }, now) === 993_000);
const behind = takeOriginFrom({ recordingStartTime: 993_000, participantJoinTime: now + 3000 }, now);
ok('device clock 3s behind the server: start moved 3s earlier on this device', behind === 990_000, behind);
ok('missing start time: no origin', takeOriginFrom({ recordingStartTime: null, participantJoinTime: now }, now) === undefined);
ok('missing server now: no origin', takeOriginFrom({ recordingStartTime: 993_000 }, now) === undefined);
ok('a start after now is clamped to now', takeOriginFrom({ recordingStartTime: now + 5000, participantJoinTime: now }, now) === now);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
