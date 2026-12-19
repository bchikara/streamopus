// Run: node --experimental-strip-types lib/audio/__checks__/program-mix.check.mjs
// The program mix as the studio's Mixer and the stream renderer read it (lib/audio/programMix.ts): limits match the
// server's (backend utils/programMix.ts), muted is 0, master multiplies every channel, faders map to percent, the
// clipping line holds after the last clipped peak.
const M = await import('../programMix.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const mix = M.readMix({ people: { a: { gain: 3 }, b: { gain: 0.5, muted: true } }, master: { gain: 0.5 }, board: 'x' });
t('a person is held to 200%', mix.people.a.gain === 2);
t('muted plays at 0', M.personLevel(mix, 'b') === 0);
t('master multiplies a person', M.personLevel(mix, 'a') === 1);
t('someone not in the list plays at master', M.personLevel(mix, 'z') === 0.5);
t('a bad bus reads as unity', mix.board.gain === 1 && M.busLevel(mix, 'board') === 0.5);
t('nothing stored = unity', M.personLevel(M.readMix(undefined), 'a') === 1);
t('fader percent round trip', M.toPercent(M.fromPercent(37, 2)) === 37 && M.fromPercent(500, 2) === 2 && M.fromPercent(-5, 2) === 0);
t('dB floor', M.toDb(0) === M.FLOOR_DB && Math.abs(M.toDb(1)) < 1e-9);
t('meter fill', M.meterFill(0) === 1 && M.meterFill(-60) === 0 && Math.abs(M.meterFill(-30) - 0.5) < 1e-9);
t('peak of samples', M.peakOf([0.1, -0.9, 0.3]) === 0.9);
const until = M.clipStep(0, -0.1, 1000);
t('a clipped peak shows the line', until === 1000 + M.CLIP_HOLD_MS);
t('a quiet block keeps it until the hold ends', M.clipStep(until, -20, 2000) === until);
t('under the line nothing shows', M.clipStep(0, -3, 5000) === 0);
const local = M.applyLocal(M.DEFAULT_MIX, { target: 'person', person: 'g', gain: 0.25 });
t('a fader moves at once locally', M.personLevel(local, 'g') === 0.25 && M.DEFAULT_MIX.people.g === undefined);
t('mute on a bus keeps its gain', M.applyLocal(M.DEFAULT_MIX, { target: 'music', muted: true }).music.gain === 1);
console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
