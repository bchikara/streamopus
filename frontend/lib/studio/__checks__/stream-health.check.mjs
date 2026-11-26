// Run: node --experimental-strip-types lib/studio/__checks__/stream-health.check.mjs
// The studio's stream health view (lib/studio/streamHealth.ts): parsing, sparkline, guests, the stream page meter.
import { frameMeter, guestSummary, levelDb, parseHealth, sparkPath, spoken } from '../streamHealth.ts';
let fail = 0;
const t = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { fail++; console.log('FAIL', name, 'got', g, 'want', w); } else console.log('ok  ', name); };

t('junk is not health', parseHealth(null), null);
t('needs a session id', parseHealth({ live: true }), null);
const h = parseHealth({
  sessionId: 's1', live: true, status: { tone: 'fail', text: 'YouTube failed.' },
  destinations: [{ id: 'e:0', format: 'portrait', platform: 'YouTube', host: 'a.rtmp.youtube.com', state: 'failed', text: 'Bad key', since: 1, liveSec: 30, reconnects: 1, canRetry: true, url: 'rtmp://secret' }, { nope: 1 }],
  outputs: [{ format: 'landscape', samples: [{ at: 1, fps: 30, kbps: 4000, levelDb: -20, dropped: 0 }, 'x'] }],
  alerts: [{ kind: 'destination', severity: 'fail', text: 'YouTube failed.', since: 1 }, { kind: 'weird', severity: 'loud', text: 'x', since: 2 }],
});
t('valid destinations kept', h.destinations.map((d) => d.id), ['e:0']);
t('a stray url never survives parsing', 'url' in h.destinations[0], false);
t('retry flag', h.destinations[0].canRetry, true);
t('samples cleaned', h.outputs[0].samples.length, 1);
t('unknown alert kinds are calm destination notes', h.alerts[1], { kind: 'destination', severity: 'warn', text: 'x', since: 2 });
t('status tone', h.status.tone, 'fail');
t('unknown state reads as connecting', parseHealth({ sessionId: 's', destinations: [{ id: 'a', state: 'boom' }] }).destinations[0].state, 'connecting');

t('sparkline needs two points', sparkPath([{ at: 0, v: 1 }], 100, 100, 100, 20), '');
t('sparkline spans the window', sparkPath([{ at: 0, v: 0 }, { at: 50, v: 10 }, { at: 100, v: 5 }], 100, 100, 100, 20), 'M0 20 L50 0 L100 10');
t('sparkline drops old points', sparkPath([{ at: -50, v: 0 }, { at: 0, v: 0 }, { at: 100, v: 10 }], 100, 100, 100, 20), 'M0 20 L100 0');
t('sparkline fixed range clamps', sparkPath([{ at: 0, v: -200 }, { at: 100, v: 0 }], 100, 100, 100, 20, { min: -100, max: 0 }), 'M0 20 L100 0');
t('flat sparkline sits on the floor', sparkPath([{ at: 0, v: 3 }, { at: 100, v: 3 }], 100, 100, 100, 20), 'M0 20 L100 20');

t('no guests', guestSummary([]).line, 'No guests in the studio.');
t('one steady guest', guestSummary([{ id: 'a', name: 'Sam', quality: 'good' }]).line, 'Sam is steady.');
t('all steady', guestSummary([{ id: 'a', name: 'Sam', quality: 'excellent' }, { id: 'b', name: 'Ada', quality: 'good' }]).line, 'Every guest is steady.');
const g = guestSummary([{ id: 'a', name: 'Sam', quality: 'good' }, { id: 'b', name: 'Ada', quality: 'poor' }, { id: 'c', name: 'Lin', quality: 'disconnected' }]);
t('choppy named, lost first', [g.line, g.rows.map((r) => r.label)], ['Lin and Ada are choppy.', ['Lost', 'Choppy', 'Steady']]);
t('many choppy', guestSummary(['A', 'B', 'C', 'D'].map((x) => ({ id: x, name: x, quality: 'fair' }))).line, 'A, B and 2 more are choppy.');
t('unknown quality is checking', guestSummary([{ id: 'a', name: 'Sam', quality: undefined }]).rows[0].label, 'Checking');

t('steady 30 fps', frameMeter(Array(60).fill(1000 / 30), 2000), { fps: 30, dropped: 0 });
t('a 100 ms stall drops 2 frames', frameMeter([33, 33, 100, 33], 200).dropped, 2);
t('no time, no frames', frameMeter([], 0), { fps: 0, dropped: 0 });
t('silence is -100 dB', levelDb(new Float32Array(128)), -100);
t('full scale square is 0 dB', levelDb([1, -1, 1, -1]), 0);
t('half scale is about -6 dB', levelDb([0.5, -0.5]), -6);
t('spoken lengths', [spoken(40), spoken(720), spoken(3840)], ['40 s', '12 min', '1 h 4 min']);

console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
