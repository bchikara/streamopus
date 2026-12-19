// Speaker labels from people's own tracks (tracker ai-diarization).
//
//   run (from backend/):  npx tsx src/utils/__checks__/speaker-tracks.check.ts
//
// A two-person interview recorded on two microphones without headphones: each
// mic also hears the other person (bleed), quieter, so speech-to-text returns
// those words again, less confidently, a little off in time, some misheard or
// missing. Measures, against who really said each word:
// - duplicate words (one spoken word in the transcript twice);
// - label accuracy (words attributed to the person who said them).
// Before/after, measured 2026-12-10 (before = the old merge: every word of
// every track, labelled with its track):
//   duplicate words 41.1% -> 0.1%, label accuracy 58.9% -> 99.9% (over 5
//   seeds; what is left is a misheard bleed word heard almost as clearly as
//   the speaker, about one in 700 words). No spoken word is lost.
// Also: which takes use tracks and which are mixed audio, solo text without a
// name prefix, and names shown through renames and merges.

import assert from 'node:assert/strict';
import { mergeTrackWords, voicesAreOwnTracks, type TrackWord } from '../trackSpeakers';
import { speakerNameMap } from '../speakerNames';
import { rng } from '../../services/__checks__/fixtures/aiQualityTakes';

let passed = 0;
let failed = 0;
function check(name: string, fn: () => void): void {
  try { fn(); passed++; } catch (e) { failed++; process.stderr.write(`FAIL ${name}\n${(e as Error).message}\n`); }
}

interface Truth extends TrackWord { who: string; id: number }

const LINES: Array<[string, string]> = [
  ['Ana', 'Welcome back to the show, today I have a very special guest with me.'],
  ['Ben', 'Thanks Ana, it is great to be here and to finally meet in person.'],
  ['Ana', 'So tell us how the bakery started and what made you take the leap.'],
  ['Ben', 'It started in my kitchen with one starter and a lot of failed loaves of bread.'],
  ['Ben', 'Two years later a neighbour asked to buy a loaf every Saturday morning.'],
  ['Ana', 'That is such a good story, and what was the hardest part after that?'],
  ['Ben', 'Pricing, without a doubt, I charged far too little for far too long.'],
  ['Ana', 'Right, right, I hear that from almost every owner we talk to.'],
  ['Ben', 'We raised prices by thirty percent and almost every customer stayed with us.'],
  ['Ana', 'Amazing, thank you so much for coming on today, Ben.'],
];

/** The real conversation, and what each microphone transcribed (own voice clear, the other person's bleed). */
function recording(seed: number): { truth: Truth[]; tracks: Array<{ speaker: string; words: Truth[] }> } {
  const rand = rng(seed);
  const truth: Truth[] = [];
  let t = 0.5;
  let id = 0;
  for (const [who, line] of LINES) {
    for (const w of line.split(' ')) {
      truth.push({ start: Number(t.toFixed(3)), end: Number((t + 0.3).toFixed(3)), text: w, who, id: id++ });
      t += 0.36 + rand() * 0.08;
    }
    t += 0.4;
  }
  const heard = (mine: string) => truth.flatMap((w) => {
    if (w.who === mine) return [{ ...w, confidence: 0.86 + rand() * 0.12 }];
    if (rand() < 0.3) return [];
    const jitter = (rand() - 0.5) * 0.24;
    const text = rand() < 0.1 ? `${w.text}s` : w.text;
    return [{ ...w, text, start: Number((w.start + jitter).toFixed(3)), end: Number((w.end + jitter).toFixed(3)), confidence: 0.5 + rand() * 0.3 }];
  });
  return { truth, tracks: [{ speaker: 'Ana', words: heard('Ana') }, { speaker: 'Ben', words: heard('Ben') }] };
}

function score(truth: Truth[], out: Array<Truth & { speaker?: string }>): { duplicates: number; accuracy: number; missing: number } {
  const seen = new Map<number, number>();
  for (const w of out) seen.set(w.id, (seen.get(w.id) ?? 0) + 1);
  const dup = [...seen.values()].reduce((n, c) => n + (c - 1), 0);
  const right = truth.filter((w) => out.some((o) => o.id === w.id && o.speaker === w.who)).length;
  return { duplicates: dup / out.length, accuracy: right / out.length, missing: truth.filter((w) => !seen.has(w.id)).length };
}

const naive = (tracks: Array<{ speaker: string; words: Truth[] }>) => tracks.flatMap((p) => p.words.map((w) => ({ ...w, speaker: p.speaker }))).sort((a, b) => a.start - b.start);

let before = { duplicates: 0, accuracy: 0 };
let after = { duplicates: 0, accuracy: 0 };
for (const seed of [1, 2, 3, 4, 5]) {
  const r = recording(seed);
  const b = score(r.truth, naive(r.tracks));
  const a = score(r.truth, mergeTrackWords(r.tracks));
  before = { duplicates: before.duplicates + b.duplicates / 5, accuracy: before.accuracy + b.accuracy / 5 };
  after = { duplicates: after.duplicates + a.duplicates / 5, accuracy: after.accuracy + a.accuracy / 5 };
  check(`seed ${seed}: no word lost, at most one in a hundred doubled or on the wrong speaker`, () => {
    assert.equal(a.missing, 0);
    assert.ok(a.duplicates <= 0.01, String(a.duplicates));
    assert.ok(a.accuracy >= 0.99, String(a.accuracy));
  });
}
process.stdout.write(`before: duplicates ${(before.duplicates * 100).toFixed(1)}%, label accuracy ${(before.accuracy * 100).toFixed(1)}%\n`);
process.stdout.write(`after:  duplicates ${(after.duplicates * 100).toFixed(1)}%, label accuracy ${(after.accuracy * 100).toFixed(1)}%\n`);

check('over all seeds: duplicates and wrong labels nearly gone', () => {
  assert.ok(after.duplicates < before.duplicates / 20 && after.accuracy > 0.99 && before.accuracy < 0.7);
});
check('a word repeated on purpose by the other person a beat later is kept twice', () => {
  const out = mergeTrackWords([
    { speaker: 'Ana', words: [{ start: 1, end: 1.3, text: 'really?', confidence: 0.9 }] },
    { speaker: 'Ben', words: [{ start: 1.8, end: 2.1, text: 'really.', confidence: 0.9 }] },
  ]);
  assert.equal(out.length, 2);
});
check('tracks first: studio mics and cameras, multitrack files; mixed: the program mix or an uploaded file', () => {
  assert.equal(voicesAreOwnTracks([{ participantId: 'a', sourceType: 'mic', sourceId: 'mic-1' }]), true);
  assert.equal(voicesAreOwnTracks([{ participantId: 'a', sourceType: 'mic', sourceId: 'mt-0' }, { participantId: 'b', sourceType: 'camera', sourceId: 'mt-1' }]), true);
  assert.equal(voicesAreOwnTracks([{ participantId: 'a', sourceType: 'camera', sourceId: 'upload-video-1' }]), false);
  assert.equal(voicesAreOwnTracks([{ participantId: 'a', sourceType: 'program', sourceId: 'program' }]), false);
  assert.equal(voicesAreOwnTracks([]), false);
});
check('names shown through renames and merges, chains followed', () => {
  const words = [{ speaker: 'Speaker 1' }, { speaker: 'Speaker 2' }, { speaker: 'Speaker 3' }];
  const map = speakerNameMap(words, [{ id: 'Speaker 1', name: 'Dana' }, { id: 'Speaker 3', sameAs: 'Speaker 2' }, { id: 'Speaker 2', sameAs: 'Speaker 1' }]);
  assert.equal(map.get('Speaker 1'), 'Dana');
  assert.equal(map.get('Speaker 2'), 'Dana');
  assert.equal(map.get('Speaker 3'), 'Dana');
});

process.stdout.write(`speaker-tracks: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
