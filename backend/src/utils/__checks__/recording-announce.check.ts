// Standalone check for the recording chat line and "is it recording now" (utils/recordingAnnounce.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/recording-announce.check.ts

import { SYSTEM_USER_ID, notesChatLine, recordingChatLine, recordingNow } from '../recordingAnnounce';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

t('started by name', recordingChatLine('Sam', true) === 'Sam started recording');
t('notes turned on by name', notesChatLine('Sam') === 'Sam turned on notes');
t('notes turned on without a name', notesChatLine('  ') === 'Notes turned on' && notesChatLine(null) === 'Notes turned on');
t('a long name is cut', notesChatLine('x'.repeat(200)).length === 80 + ' turned on notes'.length);
t('stopped by name', recordingChatLine('Sam', false) === 'Sam stopped recording');
t('nobody pressed Stop', recordingChatLine(null, false) === 'Recording stopped');
t('blank name', recordingChatLine('  ', true) === 'Recording started');
t('long name capped', recordingChatLine('x'.repeat(200), true) === `${'x'.repeat(80)} started recording`);
t('system id', SYSTEM_USER_ID === 'system');
t('a show take', recordingNow({ recordingActive: true }));
t('a meeting composite', recordingNow({ kind: 'meeting', programRecording: { egressId: 'EG_1' } }));
t('a show program recording alone is the take, not a second signal', !recordingNow({ kind: 'show', programRecording: { egressId: 'EG_1' } }));
t('nothing', !recordingNow(null) && !recordingNow({}));

process.stdout.write(`recording-announce: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
