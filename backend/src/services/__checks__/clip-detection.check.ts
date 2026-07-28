// Standalone check for the clip detector.
//
//   run:  npx tsx src/services/__checks__/clip-detection.check.ts
//
// Synthesises a transcript with a slow filler section around a fast, hook-dense
// section, then asserts the detector actually prefers the interesting part —
// plus the invariants the rest of the pipeline relies on: clip bounds land
// exactly on word edges (ffmpeg cuts there), 12-60s length, 0-100 score,
// no two kept clips covering the same moment, determinism, and no throw on
// degenerate input.
//
// Caught two real bugs when first run: toFixed(2) rounding moved cut points off
// word boundaries, and titles were derived from the window's first sentence, so
// a clip whose hook landed mid-window got titled with its filler opening.

import { detectClips, DETECTOR_VERSION } from '../clipDetectionService';
import type { ITranscriptWord } from '../../models/Transcript';

/** Build word timestamps from a script: [text, wordsPerMinute] segments. */
function build(segments: [string, number][]): { words: ITranscriptWord[]; duration: number } {
  const words: ITranscriptWord[] = [];
  let t = 0;
  for (const [text, wpm] of segments) {
    const per = 60 / wpm;
    for (const w of text.split(/\s+/)) {
      words.push({ start: Number(t.toFixed(3)), end: Number((t + per * 0.9).toFixed(3)), text: w, confidence: 0.95 });
      t += per;
    }
  }
  return { words, duration: Number(t.toFixed(2)) };
}

const filler = 'so anyway we were just kind of going through the usual things and it was fine and normal and nothing much happened really at all that day';
const hooky  = 'here is why that matters nobody talks about this the thing is most people get it completely backwards and the mistake costs them years of work what changed for me was realizing the truth is you should stop doing that immediately';

const { words, duration } = build([
  [filler, 130], [filler, 130],
  [hooky, 190],
  [filler, 130], [filler, 130],
]);

console.log(`detector=${DETECTOR_VERSION} words=${words.length} duration=${duration}s\n`);

const clips = detectClips(words, duration, 5);
if (clips.length === 0) { console.log('FAIL: no clips detected'); process.exit(1); }

clips.forEach((c, i) => {
  console.log(`#${i + 1} score=${c.score} ${c.startSec}s→${c.endSec}s (${c.signals.durationSec}s)`);
  console.log(`   hooks=${c.signals.hookCount} q=${c.signals.questionCount} pace=${c.signals.paceRatio.toFixed(2)} conf=${c.signals.meanConfidence.toFixed(2)}`);
  console.log(`   title: ${c.title}`);
});

// ── assertions ──────────────────────────────────────────────────────────────
const fails: string[] = [];
const hookyStart = words.find((w) => w.text === 'here')!.start;
const hookyEnd = words.filter((w) => w.text === 'immediately').pop()!.end;

const top = clips[0];
const topOverlapsHooky = top.endSec > hookyStart && top.startSec < hookyEnd;
if (!topOverlapsHooky) fails.push(`top clip (${top.startSec}-${top.endSec}) missed the hooky span (${hookyStart.toFixed(1)}-${hookyEnd.toFixed(1)})`);
if (top.signals.hookCount === 0) fails.push('top clip found no hook phrases');
if (!clips.every((c) => c.signals.durationSec >= 12 && c.signals.durationSec <= 60)) fails.push('a clip fell outside 12-60s');
if (!clips.every((c) => c.score >= 0 && c.score <= 100)) fails.push('score out of 0-100');
if (!clips.every((c) => c.endSec > c.startSec)) fails.push('non-positive duration');
// boundaries must land on real word edges
const starts = new Set(words.map((w) => w.start));
const ends = new Set(words.map((w) => w.end));
if (!clips.every((c) => starts.has(c.startSec) && ends.has(c.endSec))) fails.push('clip boundary not on a word edge');
// NMS: no two kept clips may mostly cover the same moment
for (let i = 0; i < clips.length; i++) {
  for (let j = i + 1; j < clips.length; j++) {
    const ov = Math.min(clips[i].endSec, clips[j].endSec) - Math.max(clips[i].startSec, clips[j].startSec);
    const frac = ov <= 0 ? 0 : ov / Math.min(clips[i].endSec - clips[i].startSec, clips[j].endSec - clips[j].startSec);
    if (frac > 0.5) fails.push(`clips ${i + 1}/${j + 1} overlap ${(frac * 100).toFixed(0)}%`);
  }
}
// determinism
const again = detectClips(words, duration, 5);
if (JSON.stringify(again) !== JSON.stringify(clips)) fails.push('not deterministic across runs');
// degenerate inputs must not throw
if (detectClips([], 0, 5).length !== 0) fails.push('empty transcript should yield no clips');
if (detectClips(words, 5, 5).length !== 0) fails.push('sub-minimum duration should yield no clips');

console.log();
if (fails.length) { fails.forEach((f) => console.log('FAIL ' + f)); process.exit(1); }
console.log(`ALL PASS (${clips.length} clips, top score ${top.score})`);
