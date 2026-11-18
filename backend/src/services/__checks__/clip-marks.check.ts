// Standalone check for the host's marks as clip hints.
//
//   run (from backend/):  node_modules/.bin/ts-node --transpile-only src/services/__checks__/clip-marks.check.ts
//
// Asserts: without marks the detector's output is exactly what it was; a
// window holding a marked moment is lifted and flagged; a mark in a dull part
// of the take still gets a candidate, cut on word edges and, where the speech
// allows, on sentence edges; a mark where nothing was said gets none; marks
// win places when the list is full; and the result is deterministic.

import { detectClips } from '../clipDetectionService';
import { coversMark, markHit, MARK_BOOST, MARK_NEAR_BOOST, windowAroundMark } from '../clipMarkHints';
import { buildSentences } from '../chapterText';
import type { ITranscriptWord } from '../../models/Transcript';

function build(segments: Array<[string, number]>, startAt = 0): { words: ITranscriptWord[]; duration: number } {
  const words: ITranscriptWord[] = [];
  let t = startAt;
  for (const [text, wpm] of segments) {
    const per = 60 / wpm;
    for (const w of text.split(/\s+/)) {
      words.push({ start: Number(t.toFixed(3)), end: Number((t + per * 0.9).toFixed(3)), text: w, confidence: 0.95 });
      t += per;
    }
  }
  return { words, duration: Number(t.toFixed(2)) };
}

const filler = 'So anyway we were just kind of going through the usual things. It was fine and normal. Nothing much happened really at all that day.';
const hooky = 'Here is why that matters. Nobody talks about this. The thing is most people get it completely backwards and the mistake costs them years of work. What changed for me was realizing the truth is you should stop doing that immediately.';

const fails: string[] = [];
const check = (ok: boolean, message: string) => { if (!ok) fails.push(message); };

// A take with one lively part and long dull stretches on both sides (about 3.5 minutes).
const { words, duration } = build([
  [filler, 120], [filler, 120], [filler, 120], [filler, 120],
  [hooky, 190],
  [filler, 120], [filler, 120], [filler, 120], [filler, 120], [filler, 120], [filler, 120], [filler, 120], [filler, 120],
]);
const starts = new Set(words.map((w) => w.start));
const ends = new Set(words.map((w) => w.end));
const sentences = buildSentences(words);
const sentenceStarts = new Set(sentences.map((s) => s.startSec));
const sentenceEnds = new Set(sentences.map((s) => s.endSec));

// ── no marks: nothing changes ────────────────────────────────────────────────
const plain = detectClips(words, duration, 5);
check(JSON.stringify(detectClips(words, duration, 5, [])) === JSON.stringify(plain), 'an empty mark list changed the output');
check(plain.every((c) => c.hostMarked === false && c.markSec === undefined && c.signals.markBoost === undefined), 'unmarked clips carry mark fields');

// ── the arithmetic ───────────────────────────────────────────────────────────
check(markHit(20, 50, [40]).marked && markHit(20, 50, [40]).boost === MARK_BOOST, 'a window holding the whole marked moment should get the full boost');
check(!markHit(20, 50, [55]).marked && markHit(20, 50, [55]).boost === MARK_NEAR_BOOST, 'a window just before the press should get the near boost, unflagged');
check(markHit(20, 50, [80]).boost === 0, 'a far mark must give nothing');
check(coversMark(20, 50, 40) && !coversMark(20, 50, 22), 'coverage of the lead-up is wrong');

// ── a mark in a dull stretch ─────────────────────────────────────────────────
const dullMark = 150; // well after the lively part
const marked = detectClips(words, duration, 5, [dullMark]);
const forMark = marked.filter((c) => c.hostMarked && c.markSec === dullMark);
console.log(`mark at ${dullMark}s in a dull stretch:`);
marked.forEach((c) => console.log(`  score=${c.score} ${c.startSec.toFixed(1)}-${c.endSec.toFixed(1)}s marked=${c.hostMarked} boost=${c.signals.markBoost ?? 0}`));
check(forMark.length >= 1, 'the mark has no candidate');
check(forMark.every((c) => coversMark(c.startSec, c.endSec, dullMark)), 'a candidate flagged for the mark does not hold the marked moment');
check(forMark.every((c) => (c.signals.markBoost ?? 0) >= MARK_BOOST * 0.6), 'a marked candidate has no clear boost');
check(marked.every((c) => starts.has(c.startSec) && ends.has(c.endSec)), 'a boundary is not on a word edge');
check(marked.every((c) => c.signals.durationSec >= 12 && c.signals.durationSec <= 60 && c.score >= 0 && c.score <= 100), 'length or score out of range');
check(JSON.stringify(detectClips(words, duration, 5, [dullMark])) === JSON.stringify(marked), 'not deterministic');
// The same windows without the mark score lower by the boost.
for (const c of forMark) {
  const same = detectClips(words, duration, 200).find((p) => p.startSec === c.startSec && p.endSec === c.endSec);
  if (same) check(c.score - same.score === (c.signals.markBoost ?? 0) || c.score === 100, 'the boost is not what was added to the score');
}
// The lively part is still found.
check(marked.some((c) => c.signals.hookCount > 0), 'the mark pushed the best unmarked moment out');

// ── a mark gets a window of its own when no scanned window can hold it ───────
const tiny = build([[filler, 120], [filler, 120]]); // about 26 s
const around = windowAroundMark(tiny.words, 20, 12, 60);
const tinySentences = buildSentences(tiny.words);
check(Boolean(around), 'no window around a mark in a short take');
check(Boolean(around) && tinySentences.some((s) => s.startSec === around!.startSec) && tinySentences.some((s) => s.endSec === around!.endSec), 'the window around a mark is not on sentence edges');
const only = build([[filler, 120]], 0); // about 13 s: shorter than any scanned window
const onlyClips = detectClips(only.words, only.duration, 5, [11]);
check(detectClips(only.words, only.duration, 5).length === 0, 'expected no scanned candidates in a 13 s take');
check(onlyClips.length === 1 && onlyClips[0].hostMarked, `a mark in a 13 s take should make one marked candidate, got ${onlyClips.length}`);
const own = windowAroundMark(words, dullMark, 12, 60);
check(Boolean(own) && sentenceStarts.has(own!.startSec) && sentenceEnds.has(own!.endSec) && coversMark(own!.startSec, own!.endSec, dullMark), 'the window cut around a mark is off the sentence edges or misses the moment');

// ── silence around the mark: nothing to cut ──────────────────────────────────
const gap = build([[filler, 120]]);
const later = build([[filler, 120]], 200);
const withGap = [...gap.words, ...later.words];
check(windowAroundMark(withGap, 100, 12, 60) === null, 'a mark in silence produced a window');
check(!detectClips(withGap, later.duration, 5, [100]).some((c) => c.markSec === 100 && c.hostMarked), 'a mark in silence produced a marked candidate');

// ── marks win places when the list is full, and every mark is served ─────────
const many = [40, 100, 130, 162];
const full = detectClips(words, duration, 3, many);
check(full.length === 3 && full.every((c) => c.hostMarked), 'with more marks than places, every place should go to a marked candidate');
const all = detectClips(words, duration, 10, many);
all.forEach((c) => console.log(`  [4 marks] score=${c.score} ${c.startSec.toFixed(1)}-${c.endSec.toFixed(1)}s marked=${c.hostMarked} mark=${c.markSec}`));
check(many.every((m) => all.some((c) => c.hostMarked && coversMark(c.startSec, c.endSec, m))), 'a mark was left without a candidate');
for (let i = 0; i < all.length; i++) {
  for (let j = i + 1; j < all.length; j++) {
    const ov = Math.min(all[i].endSec, all[j].endSec) - Math.max(all[i].startSec, all[j].startSec);
    const frac = ov <= 0 ? 0 : ov / Math.min(all[i].endSec - all[i].startSec, all[j].endSec - all[j].startSec);
    check(frac <= 0.5, `candidates ${i + 1}/${j + 1} overlap ${(frac * 100).toFixed(0)}%`);
  }
}
// Out-of-range and repeated marks are ignored, not errors.
check(JSON.stringify(detectClips(words, duration, 5, [dullMark, dullMark, -5, duration + 50, Number.NaN])) === JSON.stringify(marked), 'bad or repeated marks changed the result');

console.log();
if (fails.filter(Boolean).length) { fails.filter(Boolean).forEach((f) => console.log(`FAIL ${f}`)); process.exit(1); }
console.log(`ALL PASS (${marked.length} candidates with one mark, ${all.length} with four)`);
