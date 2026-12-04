// The waiting room's music beds (pure patterns) and the countdown text.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/webinar/__checks__/waiting-room.check.mjs
import assert from 'node:assert/strict';
import { BED_PATTERNS, MUSIC_BEDS, arpNote, gainOf, midiHz, stepSec } from '../musicBeds.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('every listed bed has a pattern, and the backend list matches', () => {
  assert.deepEqual(MUSIC_BEDS.map((b) => b.id), ['calm', 'lofi', 'bright']);
  for (const b of MUSIC_BEDS) assert.ok(BED_PATTERNS[b.id]);
});
t('patterns loop: chords of real notes, steps inside one bar', () => {
  for (const p of Object.values(BED_PATTERNS)) {
    assert.ok(p.chords.length >= 2 && p.bpm >= 50 && p.bpm <= 140);
    for (const c of p.chords) for (const n of c) assert.ok(n >= 36 && n <= 96);
    for (const s of [...p.kick, ...p.hat, ...p.arp]) assert.ok(Number.isInteger(s) && s >= 0 && s < 16);
  }
});
t('calm has no drums', () => assert.equal(BED_PATTERNS.calm.kick.length + BED_PATTERNS.calm.hat.length, 0));
t('A4 is 440 Hz', () => assert.equal(midiHz(69), 440));
t('a sixteenth at 60 bpm is a quarter second', () => assert.equal(stepSec(60), 0.25));
t('arpeggio walks up the chord an octave higher', () => {
  assert.equal(arpNote([64, 60, 67], 0), 72);
  assert.equal(arpNote([64, 60, 67], 4), 76);
});
t('volume maps to a quiet gain, clamped', () => {
  assert.equal(gainOf(0), 0);
  assert.ok(gainOf(100) <= 0.35 && gainOf(100) > gainOf(50));
  assert.equal(gainOf(400), gainOf(100));
});

console.log(`waiting-room: ${passed} passed`);
