// Standalone check for when a composed program is on air (utils/programOnAir.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/program-on-air.check.ts
//
// Asserts: a stream is always on air; a take is on air only with the finished-show recording and
// not audio-only; nothing running is off air.

import { programOnAir } from '../programOnAir';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

t('stream open is on air', programOnAir({ streamOpen: true }));
t('stream open even in audio-only', programOnAir({ streamOpen: true, audioOnly: true }));
t('plain take is not on air', !programOnAir({ streamOpen: false, recordingActive: true, recordProgram: false }));
t('take with finished show is on air', programOnAir({ streamOpen: false, recordingActive: true, recordProgram: true }));
t('audio-only take with finished show is not', !programOnAir({ streamOpen: false, recordingActive: true, recordProgram: true, audioOnly: true }));
t('nothing running is off air', !programOnAir({ streamOpen: false, recordProgram: true }));

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
