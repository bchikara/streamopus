// Standalone check for the rehearsal state machine (utils/rehearsal.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/rehearsal.check.ts
//
// Asserts: idle -> rehearsal -> idle; rehearsal -> live through Go live (the stream is allowed and ends the
// rehearsal); no rehearsal once live or mid-take; no take and no finished-show egress during an unrecorded
// rehearsal; a recorded rehearsal's take is allowed and named as a rehearsal; stored values are read safely.

import {
  egressVerdict, endRehearsal, LIVE_ALREADY, mayRecord, OFF, phaseOf, readRehearsal, RECORDING_ALREADY,
  REHEARSAL_NOT_RECORDED, rehearsalTakeName, startRehearsal,
} from '../rehearsal';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const started = startRehearsal({ current: OFF, live: false, recording: false, record: false, now: 1000 });
t('idle -> rehearsal', started.ok && started.value.on && started.value.since === 1000);
const r = started.ok ? started.value : OFF;
t('phase is rehearsal', phaseOf(r, false) === 'rehearsal');
t('rehearsal -> idle', phaseOf(endRehearsal(), false) === 'idle');

const again = startRehearsal({ current: r, live: false, recording: false, record: true, now: 9000 });
t('starting again keeps the clock and takes the new record choice', again.ok && again.value.since === 1000 && again.value.record);

const live = startRehearsal({ current: OFF, live: true, recording: false, record: false, now: 1 });
t('live -> rehearsal refused', !live.ok && live.message === LIVE_ALREADY);
const mid = startRehearsal({ current: OFF, live: false, recording: true, record: false, now: 1 });
t('mid-take -> rehearsal refused', !mid.ok && mid.message === RECORDING_ALREADY);

t('outside a rehearsal a stream is a plain stream', egressVerdict(OFF, 'stream') === 'allow');
t('rehearsal -> live: stream egress ends the rehearsal', egressVerdict(r, 'stream') === 'allow-and-end-rehearsal');
t('after going live the phase is live', phaseOf(endRehearsal(), true) === 'live');
t('no finished-show egress during an unrecorded rehearsal', egressVerdict(r, 'program') === 'refuse');
t('private test stream allowed during rehearsal', egressVerdict(r, 'test') === 'allow');
const rec = again.ok ? again.value : OFF;
t('finished-show egress allowed in a recorded rehearsal', egressVerdict(rec, 'program') === 'allow');

const noTake = mayRecord(r);
t('no take during an unrecorded rehearsal', !noTake.ok && noTake.message === REHEARSAL_NOT_RECORDED);
const take = mayRecord(rec);
t('recorded rehearsal: take marked as rehearsal', take.ok && take.value.rehearsalTake);
const normal = mayRecord(OFF);
t('outside a rehearsal: a normal take', normal.ok && !normal.value.rehearsalTake);

t('take name prefixed', rehearsalTakeName('Episode 4') === 'Rehearsal · Episode 4');
t('take name never doubled', rehearsalTakeName(rehearsalTakeName('Episode 4')) === 'Rehearsal · Episode 4');
t('empty take name', rehearsalTakeName('  ') === 'Rehearsal · Recording');

t('stored Date read', readRehearsal({ on: true, record: true, since: new Date(5000) }).since === 5000);
t('garbage is no rehearsal', !readRehearsal('yes').on && !readRehearsal({ on: 'true' }).on && !readRehearsal(null).on);

if (failed) {
  process.stdout.write(`\n${failed} rehearsal check(s) failed\n`);
  process.exit(1);
}
process.stdout.write('\nrehearsal checks passed\n');
