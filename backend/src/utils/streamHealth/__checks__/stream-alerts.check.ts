// Standalone check for stream health alerts (with hysteresis), the status line, and the post-stream report.
//
//   run (from backend/):  npx tsx src/utils/streamHealth/__checks__/stream-alerts.check.ts

import { NEW_ALERTS, activeAlerts, bitrateBaseline, statusLine, stepAlerts, stepGate, type AlertState } from '../alerts';
import { NEW_STATS, addSample, buildReport, liveSeconds, reconnectCount, worstMoments } from '../report';
import type { DestinationHealth, HealthSample } from '../types';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const T0 = 10_000_000;
const sample = (at: number, p: Partial<HealthSample> = {}): HealthSample => ({ at, fps: 30, kbps: 4000, levelDb: -20, dropped: 0, ...p });

/** Feed readings every 2 s from `from` to `to` (ms after T0), built by `make`. */
function run(state: AlertState, hist: HealthSample[], from: number, to: number, make: (at: number) => HealthSample, live = true): AlertState {
  let s = state;
  for (let at = T0 + from; at <= T0 + to; at += 2000) {
    hist.push(make(at));
    s = stepAlerts(s, hist, live, at);
  }
  return s;
}

// Gate hysteresis
let g = stepGate({ on: false, since: null, clearSince: null }, true, false, 0, 5000, 5000);
t('gate waits before turning on', !g.on && g.since === 0);
g = stepGate(g, true, false, 5000, 5000, 5000);
t('gate turns on after the hold', g.on);
g = stepGate(g, false, false, 6000, 5000, 5000);
t('between the lines it stays on', g.on && g.clearSince === null);
g = stepGate(g, false, true, 7000, 5000, 5000);
g = stepGate(g, false, true, 11_000, 5000, 5000);
t('not off before the clearing hold', g.on);
g = stepGate(g, false, true, 12_000, 5000, 5000);
t('off after the clearing hold', !g.on);
t('a blip resets the wait', !stepGate(stepGate({ on: false, since: 0, clearSince: null }, false, true, 3000, 5000, 5000), true, false, 4000, 5000, 5000).on);

// Bitrate: drop > 40% for 10 s
const hist: HealthSample[] = [];
let s = run(NEW_ALERTS, hist, 0, 60_000, (at) => sample(at));
t('baseline is the usual bitrate', bitrateBaseline(hist, T0 + 60_000) === 4000);
s = run(s, hist, 62_000, 70_000, (at) => sample(at, { kbps: 2000 }));
t('a 50% drop for 8 s is not yet an alert', !s.bitrate.on);
s = run(s, hist, 72_000, 74_000, (at) => sample(at, { kbps: 2000 }));
t('a 50% drop for 10 s is an alert', s.bitrate.on && s.bitrate.ref === 4000);
s = run(s, hist, 76_000, 140_000, (at) => sample(at, { kbps: 2000 }));
t('a long drop keeps its reference and stays on', s.bitrate.on && s.bitrate.ref === 4000);
s = run(s, hist, 142_000, 148_000, (at) => sample(at, { kbps: 3000 }));
t('back to 75% clears only after 10 s', s.bitrate.on);
s = run(s, hist, 150_000, 154_000, (at) => sample(at, { kbps: 3000 }));
t('back to 75% for 10 s clears', !s.bitrate.on);
const h2: HealthSample[] = [];
let s2 = run(NEW_ALERTS, h2, 0, 60_000, (at) => sample(at));
s2 = run(s2, h2, 62_000, 90_000, (at) => sample(at, { kbps: 2600 }));
t('a 35% drop is never an alert', !s2.bitrate.on);

// Frame rate under 25
const h3: HealthSample[] = [];
let s3 = run(NEW_ALERTS, h3, 0, 4000, (at) => sample(at, { fps: 20 }));
t('low fps for 4 s is not an alert', !s3.fps.on);
s3 = run(s3, h3, 6000, 6000, (at) => sample(at, { fps: 20 }));
t('low fps for 6 s is an alert', s3.fps.on);
s3 = run(s3, h3, 8000, 30_000, (at) => sample(at, { fps: 26 }));
t('26 fps does not clear it (needs 27)', s3.fps.on);
s3 = run(s3, h3, 32_000, 38_000, (at) => sample(at, { fps: 30 }));
t('30 fps for 6 s clears it', !s3.fps.on);

// Silence for 10 s while live
const h4: HealthSample[] = [];
let s4 = run(NEW_ALERTS, h4, 0, 8000, (at) => sample(at, { levelDb: -90 }));
t('8 s of silence is not an alert', !s4.silence.on);
s4 = run(s4, h4, 10_000, 10_000, (at) => sample(at, { levelDb: -90 }));
t('10 s of silence is an alert', s4.silence.on);
t('silence alert says how long', activeAlerts(s4, h4[h4.length - 1], [], T0 + 14_000).find((a) => a.kind === 'silence')?.text === 'No sound on air for 14 s.');
t('silence is calm, not red', activeAlerts(s4, undefined, [], T0 + 14_000).every((a) => a.severity === 'warn'));
s4 = run(s4, h4, 12_000, 14_000, (at) => sample(at, { levelDb: -30 }));
t('sound for 2 s clears it', !s4.silence.on);
const h5: HealthSample[] = [];
t('off air nothing alerts', JSON.stringify(run(NEW_ALERTS, h5, 0, 30_000, (at) => sample(at, { levelDb: -90, fps: 5 }), false)) === JSON.stringify(NEW_ALERTS));

// Destinations and the status line
const dest = (p: Partial<DestinationHealth>): DestinationHealth => ({ id: 'e:0', format: 'landscape', platform: 'YouTube', host: 'a.rtmp.youtube.com', state: 'live', since: T0, liveSec: 0, reconnects: 0, canRetry: false, ...p });
const failedYt = dest({ state: 'failed', text: 'The platform did not accept the stream key.' });
const da = activeAlerts(NEW_ALERTS, undefined, [failedYt, dest({ id: 'e:1', platform: 'Twitch' })], T0);
t('a failed destination is the only red alert', da.length === 1 && da[0].severity === 'fail' && da[0].text.startsWith('YouTube failed.'));
t('not live', statusLine([], []).tone === 'idle' && statusLine([dest({ state: 'ended' })], []).text === 'Not live.');
t('all good names the platforms', statusLine([dest({}), dest({ platform: 'Twitch' })], []).text === 'All good. Live on YouTube and Twitch.');
t('a failure wins and is red', statusLine([dest({}), failedYt], []).tone === 'fail');
t('reconnecting is calm', (() => { const l = statusLine([dest({ platform: 'Twitch', state: 'reconnecting' })], []); return l.tone === 'warn' && l.text === 'Twitch is reconnecting.'; })());
t('custom destination named by its server', statusLine([dest({ platform: 'Custom', host: 'cue-rtmp', state: 'connecting' })], []).text === 'Connecting to cue-rtmp.');
t('a warn alert shows when the destinations are fine', statusLine([dest({})], [{ kind: 'fps', severity: 'warn', text: 'Low fps', since: 0 }]).text === 'Low fps');

// Report
const ev = [{ at: 0, state: 'connecting' as const }, { at: 2000, state: 'live' as const }, { at: 62_000, state: 'reconnecting' as const }, { at: 70_000, state: 'live' as const }, { at: 130_000, state: 'failed' as const, reason: 'network' as const }];
t('live seconds add up the live stretches', liveSeconds(ev, 200_000) === 120);
t('live seconds stop at the end', liveSeconds([{ at: 0, state: 'live' }], 30_000) === 30);
t('reconnects: times back live after being live', reconnectCount(ev) === 1 && reconnectCount([]) === 0);
const w = worstMoments([
  { kind: 'fps', severity: 'warn', text: 'a', from: 10_000, to: 20_000 },
  { kind: 'silence', severity: 'warn', text: 'b', from: 30_000, to: 90_000 },
  { kind: 'destination', severity: 'fail', text: 'c', from: 130_000, to: null },
], 0, 200_000);
t('worst moments: failures first, then longest', w.map((x) => x.text).join('') === 'cba' && w[0].lengthSec === 70 && w[2].atSec === 10);
let stats = NEW_STATS;
[sample(0, { fps: 30, kbps: 4000, dropped: 1 }), sample(2000, { fps: 20, kbps: 2000, levelDb: -80, dropped: 3 }), sample(4000, { fps: 25, kbps: 3000, levelDb: -80 })].forEach((x) => { stats = addSample(stats, x); });
const rep = buildReport({ startedAt: 0, endedAt: 200_000, dests: [{ platform: 'YouTube', host: 'a.rtmp.youtube.com', format: 'landscape', events: ev }], episodes: [], stats });
t('report duration', rep.durationSec === 200);
t('report per destination', rep.destinations[0].liveSec === 120 && rep.destinations[0].reconnects === 1 && rep.destinations[0].failures === 1 && rep.destinations[0].endState === 'failed' && rep.destinations[0].lastReason === 'network');
t('report output averages', rep.output?.avgFps === 25 && rep.output.minFps === 20 && rep.output.avgKbps === 3000 && rep.output.droppedFrames === 4 && rep.output.silentSec === 4);
t('no readings: no output section', buildReport({ startedAt: 0, endedAt: 1, dests: [], episodes: [], stats: NEW_STATS }).output === null);

process.stdout.write(failed ? `\n${failed} failed\n` : '\nall passed\n');
process.exit(failed ? 1 : 0);
