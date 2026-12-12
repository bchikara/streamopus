// The show clock's anchors (utils/showClock.ts, live-presentation-misc): when
// the show went live and the take clock, with its pauses; and the timer
// widget kept by the scene schema.
//
//   run (from backend/):  npx tsx src/utils/__checks__/show-clock.check.ts

import { elapsedMs, showClockOf } from '../showClock';
import { sanitizeScenes } from '../sceneSchema';

let failed = 0;
const t = (name: string, ok: boolean, detail?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${!ok && detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}\n`);
};

const T = 1_000_000_000;
const idle = showClockOf({});
t('nothing running: no anchors', idle.liveAt === null && idle.take === null);
t('nothing running: no elapsed time', elapsedMs(idle, 'live', T) === null && elapsedMs(idle, 'take', T) === null);

const live = showClockOf({ liveAt: new Date(T) });
t('live for 65 s', elapsedMs(live, 'live', T + 65_000) === 65_000);
t('never negative (a clock a little behind)', elapsedMs(live, 'live', T - 500) === 0);

const stoppedTake = showClockOf({ recordingActive: false, recordingStartTime: new Date(T) });
t('a stopped take has no take clock', stoppedTake.take === null);

const pauses = [{ from: new Date(T + 10_000), to: new Date(T + 15_000) }, { from: new Date(T + 30_000), to: new Date(T + 32_000) }];
const take = showClockOf({ recordingActive: true, recordingStartTime: new Date(T), recordingPauses: pauses });
t('finished pauses add up', take.take?.pausedMs === 7000, take);
t('take clock skips its pauses', elapsedMs(take, 'take', T + 60_000) === 53_000);
const paused = showClockOf({ recordingActive: true, recordingStartTime: new Date(T), recordingPauses: pauses, recordingPausedAt: new Date(T + 40_000) });
t('paused: the take clock holds', elapsedMs(paused, 'take', T + 40_000) === 33_000 && elapsedMs(paused, 'take', T + 90_000) === 33_000);
t('a broken pause is ignored', showClockOf({ recordingActive: true, recordingStartTime: new Date(T), recordingPauses: [{ from: new Date(T + 5000), to: new Date(T + 1000) }] }).take?.pausedMs === 0);

const scene = (props: Record<string, unknown>) => sanitizeScenes([{ id: 's1', name: 'Live', layers: [{ id: 'l1', type: 'widget', name: 'Timer', x: 0, y: 0, w: 10, h: 10, props }] }]);
const kept = scene({ kind: 'timer', from: 'take', title: 'Take' });
const keptProps = typeof kept === 'string' ? null : kept[0].layers[0].props;
t('scene schema keeps a timer and what it counts from', keptProps?.kind === 'timer' && keptProps.from === 'take', keptProps);
const odd = scene({ kind: 'timer', from: 'yesterday' });
t('an unknown start is "live"', typeof odd !== 'string' && odd[0].layers[0].props.from === 'live');
const other = scene({ kind: 'clock', from: 'take' });
t('other widgets get no "from"', typeof other !== 'string' && !('from' in other[0].layers[0].props));

process.stdout.write(failed ? `show-clock: ${failed} failed\n` : 'show-clock: all passed\n');
process.exit(failed ? 1 : 0);
