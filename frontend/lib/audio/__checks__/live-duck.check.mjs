// Run: node --experimental-strip-types lib/audio/__checks__/live-duck.check.mjs
// The live ducker (lib/audio/liveDuck.ts), as the stream renderer and the studio both run it: the music's gain over
// time from a voice-activity sequence. Defaults -12 dB, attack 150 ms, release 600 ms; straight lines in dB; the
// hold keeps short gaps between words from pumping the music; a level sequence goes through the gate the same way.
const D = await import('../liveDuck.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
const db = (g) => 20 * Math.log10(g);
const S = D.LIVE_DUCK;
const STEP = 10;

t('defaults: -12 dB, 150 ms attack, 600 ms release', S.depthDb === -12 && S.attackMs === 150 && S.releaseMs === 600);
t('dB and gain round trip', near(D.dbToGain(-12), 0.251188643, 1e-6) && near(D.gainToDb(D.dbToGain(-6)), -6));

// 1 s silence, 1 s talking, 1.5 s silence, in 10 ms steps. g[i] is the gain after step i.
const seq = [...Array(100).fill(false), ...Array(100).fill(true), ...Array(150).fill(false)];
const g = D.duckEnvelope(seq, STEP);
t('full level before anyone talks', g.slice(0, 100).every((x) => x === 1));
t('70 ms into talking it is 5.6 dB down', near(db(g[106]), -5.6), db(g[106]).toFixed(3));
t('fully ducked 150 ms after talking starts', near(db(g[114]), -12) && near(db(g[113]), -11.2));
t('stays ducked while talking', g.slice(115, 200).every((x) => near(db(x), -12)));
t('300 ms into the release it is half way back', near(db(g[229]), -6), db(g[229]).toFixed(3));
t('back to full 600 ms after talking stops', g[259] === 1 && near(db(g[258]), -0.2));
t('never louder than full, never below the depth', g.every((x) => x <= 1 && db(x) >= -12 - 1e-9));
t('monotonic down during attack', g.slice(100, 115).every((x, i, a) => i === 0 || x <= a[i - 1]));
t('monotonic up during release', g.slice(200, 260).every((x, i, a) => i === 0 || x >= a[i - 1]));

// A short word: the music does not reach the full depth, then comes back from where it was.
const blip = D.duckEnvelope([...Array(5).fill(true), ...Array(100).fill(false)], STEP);
t('a 50 ms word dips by a third of the depth', near(db(blip[4]), -4));
t('and is back 200 ms later (a third of the release)', blip[24] === 1 && blip[23] < 1);

// Gate with hold: talking with 100 ms gaps between words stays ducked; the hold then releases.
const LOUD = -20, QUIET = -70;
const words = [];
for (let w = 0; w < 6; w++) words.push(...Array(30).fill(LOUD), ...Array(10).fill(QUIET));
const levels = [...Array(20).fill(QUIET), ...words, ...Array(100).fill(QUIET)];
const lg = D.duckFromLevels(levels, STEP);
const lastQuietStart = 20 + words.length - 10;
t('short gaps between words do not pump the music', lg.slice(35, lastQuietStart + 10).every((x) => near(db(x), -12)));
t('the hold keeps it down until 250 ms after the last word', near(db(lg[lastQuietStart + 23]), -12) && db(lg[lastQuietStart + 24]) > -12);
t('then it releases and comes all the way back', lg[lg.length - 1] === 1);
t('below the threshold nothing ducks', D.duckFromLevels(Array(50).fill(-50), STEP).every((x) => x === 1));
t('gate opens at the threshold', D.gateStep(D.GATE_CLOSED, S.thresholdDb, STEP).open && !D.gateStep(D.GATE_CLOSED, S.thresholdDb - 0.1, STEP).open);

// Settings: a different depth and zero depth.
const deep = D.duckEnvelope(Array(30).fill(true), STEP, { ...S, depthDb: -20 });
t('depth setting is honoured', near(db(deep[29]), -20));
t('0 dB depth never ducks', D.duckEnvelope(Array(30).fill(true), STEP, { ...S, depthDb: 0 }).every((x) => x === 1));

// Level meter.
t('rms of silence is -Infinity, of a full square wave 0 dB', D.rmsDb(new Float32Array(64)) === -Infinity && near(D.rmsDb(Float32Array.from({ length: 64 }, (_, i) => (i % 2 ? 1 : -1))), 0));
t('rms of a sine at 0.1 is about -23 dB', near(D.rmsDb(Float32Array.from({ length: 4800 }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 440 * i) / 48000))), -23.01, 0.05));

if (fail) { console.log(`\n${fail} check(s) failed`); process.exit(1); }
console.log('\nall live-duck checks passed');
