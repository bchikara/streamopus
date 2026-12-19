// Run: node --experimental-strip-types lib/recording/__checks__/take-trigger.check.mjs
// Who records when a take starts, whoever started it (lib/recording/takeTrigger.ts).
import { hostTrackMissing, takeStartDecision } from '../takeTrigger.ts';
let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };

t('producer starts: host records', takeStartDecision({ role: 'host', onStage: true, recordingTakeId: null, takeId: 'T1' }), 'start');
t('producer starts before stage state: host still records', takeStartDecision({ role: 'host', onStage: false, recordingTakeId: null, takeId: 'T1' }), 'start');
t('host started it: echo is a no-op', takeStartDecision({ role: 'host', onStage: true, recordingTakeId: 'T1', takeId: 'T1' }), 'already-recording');
t('host with an earlier take still uploading records the new one', takeStartDecision({ role: 'host', onStage: true, recordingTakeId: null, takeId: 'T2' }), 'start');
t('stage guest records', takeStartDecision({ role: 'guest', onStage: true, recordingTakeId: null, takeId: 'T1' }), 'start');
t('backstage guest does not', takeStartDecision({ role: 'guest', onStage: false, recordingTakeId: null, takeId: 'T1' }), 'not-recorded');
t('producer never records', takeStartDecision({ role: 'producer', onStage: false, recordingTakeId: null, takeId: 'T1' }), 'not-recorded');
t('policy keeps guests from recording locally', takeStartDecision({ role: 'guest', onStage: true, recordingTakeId: null, takeId: 'T1', guestLocal: false }), 'not-recorded');
t('policy never stops the host', takeStartDecision({ role: 'host', onStage: true, recordingTakeId: null, takeId: 'T1', guestLocal: false }), 'start');
t('an older server without the flag: guests record', takeStartDecision({ role: 'guest', onStage: true, recordingTakeId: null, takeId: 'T1', guestLocal: undefined }), 'start');
t('producer on a stale stage list still never records', takeStartDecision({ role: 'producer', onStage: true, recordingTakeId: null, takeId: 'T1' }), 'not-recorded');

t('host recorder off while room records: warn', hostTrackMissing({ role: 'host', roomRecording: true, selfRecording: false }), true);
t('host recorder on: no warning', hostTrackMissing({ role: 'host', roomRecording: true, selfRecording: true }), false);
t('room idle: no warning', hostTrackMissing({ role: 'host', roomRecording: false, selfRecording: false }), false);
t('producer is never warned', hostTrackMissing({ role: 'producer', roomRecording: true, selfRecording: false }), false);
process.exit(fail ? 1 : 0);
