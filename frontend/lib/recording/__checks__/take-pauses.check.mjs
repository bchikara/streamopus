// Run: node --experimental-strip-types lib/recording/__checks__/take-pauses.check.mjs
//
// Pause / resume math (lib/recording/takePauses.ts) and the take timeline it produces: segments
// recorded either side of a pause meet with no gap once stitched (the backend's gapsBetween rule,
// mirrored below), a late joiner lands at the same place on the timeline as everyone else, the
// clock stands still while paused, and the countdown number is right for someone arriving mid-way.
import {
  activeTakeMs, countdownNumber, normalizePauses, pausedBefore, segmentOffsetMs, takeCuts, toLocalClock,
} from '../takePauses.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };

// backend services/takeStitchService.ts gapsBetween, in ms: lost media to fill before each segment.
const MIN_GAP_MS = 50;
const gapsBetween = (segs) => segs.map((s, i) => {
  const gap = i === 0 ? s.startMs : s.startMs - (segs[i - 1].startMs + segs[i - 1].durationMs);
  return gap >= MIN_GAP_MS ? gap : 0;
});

// One device's recorder: wall-clock events -> segments on the take's timeline.
function record({ origin, joinAt, pausedBeforeMs = 0, events, endAt }) {
  const segs = [];
  let pausedMs = 0;
  let segStart = joinAt;
  let pausedSince = null;
  for (const e of events) {
    if (e.type === 'pause' && pausedSince === null) {
      segs.push({ startMs: segmentOffsetMs(segStart, origin, pausedBeforeMs + pausedMs), durationMs: e.at - segStart });
      pausedSince = e.at;
    } else if (e.type === 'resume' && pausedSince !== null) {
      pausedMs += e.at - pausedSince;
      pausedSince = null;
      segStart = e.at;
    }
  }
  if (pausedSince === null) segs.push({ startMs: segmentOffsetMs(segStart, origin, pausedBeforeMs + pausedMs), durationMs: endAt - segStart });
  return segs;
}

const T0 = 1_000_000;
// Take: record 0-20 s, paused 20-50 s, record 50-80 s, paused 80-90 s, record 90-100 s, stop.
const events = [
  { type: 'pause', at: T0 + 20_000 }, { type: 'resume', at: T0 + 50_000 },
  { type: 'pause', at: T0 + 80_000 }, { type: 'resume', at: T0 + 90_000 },
];
const host = record({ origin: T0, joinAt: T0, events, endAt: T0 + 100_000 });
ok('host: three segments', host.length === 3, host);
ok('host: segment after the first pause starts where the first ended (20 s)', host[1].startMs === 20_000, host[1]);
ok('host: third segment at 50 s on the take', host[2].startMs === 50_000, host[2]);
ok('host: no gap filled anywhere (no dead air)', gapsBetween(host).every((g) => g === 0), gapsBetween(host));
const total = host.reduce((n, s) => n + s.durationMs, 0);
ok('host: finished take is 60 s (100 s minus 40 s paused)', total === 60_000, total);

// A guest joins at 60 s wall (after the first pause): the room tells them 30 s were paused before.
const closed = [{ from: T0 + 20_000, to: T0 + 50_000 }];
const before = pausedBefore(closed, T0, T0 + 60_000);
ok('late joiner: 30 s paused before joining', before === 30_000, before);
const guest = record({ origin: T0, joinAt: T0 + 60_000, pausedBeforeMs: before, events: events.slice(2), endAt: T0 + 100_000 });
ok('late joiner: first segment at 30 s on the take (same place as the host at that wall time)', guest[0].startMs === 30_000, guest[0]);
ok('late joiner: padded only for the stretch before they joined', gapsBetween(guest)[0] === 30_000 && gapsBetween(guest)[1] === 0, gapsBetween(guest));
ok('late joiner: their last segment lines up with the host\'s', guest[1].startMs === host[2].startMs, [guest[1], host[2]]);

// Someone joining while paused: the open pause counts up to now, nothing recorded until resume.
const openPauses = normalizePauses(closed, T0 + 80_000, T0 + 85_000);
const beforeOpen = pausedBefore(openPauses, T0, T0 + 85_000);
ok('joining mid-pause: closed plus open pause so far (35 s)', beforeOpen === 35_000, beforeOpen);
const late = record({ origin: T0, joinAt: T0 + 85_000, pausedBeforeMs: beforeOpen, events: [{ type: 'pause', at: T0 + 85_000 }, { type: 'resume', at: T0 + 90_000 }], endAt: T0 + 100_000 });
ok('joining mid-pause: first segment at 50 s, like the host\'s after resume', late.length === 2 && late[1].startMs === 50_000, late);

// Ending while paused: the last segment is the one before the pause, nothing missing.
const endedPaused = record({ origin: T0, joinAt: T0, events: events.slice(0, 3), endAt: T0 + 85_000 });
ok('ending while paused keeps both segments and no gap', endedPaused.length === 2 && gapsBetween(endedPaused).every((g) => g === 0), endedPaused);

// The clock.
const all = normalizePauses(closed, T0 + 80_000, T0 + 85_000);
ok('clock at 70 s wall is 40 s', activeTakeMs(T0, T0 + 70_000, closed) === 40_000);
ok('clock stands still while paused', activeTakeMs(T0, T0 + 82_000, all) === activeTakeMs(T0, T0 + 85_000, all), [activeTakeMs(T0, T0 + 82_000, all)]);
ok('overlapping pauses merge', normalizePauses([{ from: 0, to: 10 }, { from: 5, to: 20 }], null, 30).length === 1);

const cuts = takeCuts(T0, [{ from: T0 + 20_000, to: T0 + 50_000 }, { from: T0 + 80_000, to: T0 + 90_000 }]);
ok('cuts on the finished timeline: 20 s (30 s out) and 50 s (10 s out)', cuts[0].atMs === 20_000 && cuts[0].durationMs === 30_000 && cuts[1].atMs === 50_000 && cuts[1].durationMs === 10_000, cuts);

// Countdown, on a device whose clock is 2 s behind the server.
const serverNow = 5_000_000;
const now = serverNow - 2_000;
const endsAt = toLocalClock(serverNow + 3_000, serverNow, now);
ok('server end time moved onto this clock', endsAt === now + 3_000, endsAt);
ok('countdown shows 3 at the start', countdownNumber(endsAt, now) === 3);
ok('countdown shows 2 after 1.2 s', countdownNumber(endsAt, now + 1_200) === 2);
ok('arriving 2.5 s in shows 1', countdownNumber(endsAt, now + 2_500) === 1);
ok('countdown done shows 0', countdownNumber(endsAt, now + 3_000) === 0 && countdownNumber(endsAt, now + 9_000) === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
