// Standalone check for the live meeting transcript stitching (utils/meetingStitch.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/meeting-stitch.check.ts
//
// Asserts: overlapping 8 s windows every 6 s give back the spoken text with no word twice and none
// lost at the boundaries; Whisper's timing jitter across the cut does not double a word; a real
// repeat ("very very") is kept; a gap commits what waited; the last window (final) and the quiet
// flush commit the tail; lines join punctuation.

import { EMPTY_STITCH, flushStitch, lineOf, repeatedAtCut, stitchChunk, type MeetChunk, type MeetWord, type StitchState } from '../meetingStitch';

let failed = 0;
const t = (name: string, ok: boolean, got?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok || got === undefined ? '' : ` -> ${JSON.stringify(got)}`}\n`);
};

const SPEECH = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twentyone twentytwo twentythree twentyfour twentyfive twentysix twentyseven twentyeight twentynine thirty'.split(' ');
/** The truth: one word every 600 ms, each 450 ms long. */
const spoken: MeetWord[] = SPEECH.map((text, i) => ({ start: i * 600, end: i * 600 + 450, text }));

/** What Whisper would hear in [from, from+dur): words that are at least partly inside, with optional jitter. */
function hear(from: number, dur: number, jitter = 0): MeetChunk {
  const words = spoken
    .filter((w) => w.end > from && w.start < from + dur)
    .map((w, i) => ({ start: Math.max(0, (w.start - from + (i % 2 ? jitter : -jitter)) / 1000), end: Math.min(dur, w.end - from) / 1000, text: w.text }));
  return { startMs: from, durationMs: dur, words };
}

function run(chunks: MeetChunk[], finalLast = true): string[] {
  let state: StitchState = EMPTY_STITCH;
  const out: string[] = [];
  chunks.forEach((c, i) => {
    const r = stitchChunk(state, c, finalLast && i === chunks.length - 1);
    state = r.state;
    out.push(...r.commit.map((w) => w.text));
  });
  out.push(...flushStitch(state).commit.map((w) => w.text));
  return out;
}

const windows = (step: number, dur: number, jitter = 0) => {
  const list: MeetChunk[] = [];
  for (let from = 0; from < spoken[spoken.length - 1].end; from += step) list.push(hear(from, dur, jitter));
  return list;
};

const plain = run(windows(6000, 8000));
t('overlapping windows give the speech back exactly', plain.join(' ') === SPEECH.join(' '), plain.join(' '));
t('no word appears twice', new Set(plain).size === plain.length);

const jittered = run(windows(6000, 8000, 180));
t('timing jitter at the cut does not double or drop a word', jittered.join(' ') === SPEECH.join(' '), jittered.join(' '));

const wide = run(windows(5000, 10000));
t('a wider overlap (10 s every 5 s) is still exact', wide.join(' ') === SPEECH.join(' '), wide.join(' '));

// The same word heard by both windows with times that straddle the cut: dropped once by text.
const tail: MeetWord[] = [{ start: 6800, end: 7200, text: 'project,' }];
t('a double hearing across the cut is caught', repeatedAtCut(tail, [{ start: 6900, end: 7300, text: 'Project' }, { start: 7400, end: 7700, text: 'plan' }]) === 1);
t('a real repeat later in time is kept', repeatedAtCut([{ start: 1000, end: 1300, text: 'very' }], [{ start: 1400, end: 1700, text: 'very' }]) === 0);

// A gap: the speaker went quiet, the browser sent nothing for a while, then a fresh window.
const gapState = stitchChunk(EMPTY_STITCH, hear(0, 8000)).state;
t('the end of a window waits for the next one', gapState.pending.length > 0, gapState.pending.map((w) => w.text));
const afterGap = stitchChunk(gapState, { startMs: 30_000, durationMs: 8000, words: [{ start: 0.5, end: 0.9, text: 'later' }] }, true);
t('a gap commits what waited, then the new words', afterGap.commit.map((w) => w.text).join(' ') === `${gapState.pending.map((w) => w.text).join(' ')} later`, afterGap.commit.map((w) => w.text));

// The quiet flush commits the tail, and a window that arrives afterwards does not repeat it.
const flushed = flushStitch(gapState);
t('quiet flush commits the waiting words', flushed.commit.length === gapState.pending.length && flushed.state.pending.length === 0);
const next = stitchChunk(flushed.state, hear(6000, 8000), true);
const joined = [...stitchChunk(EMPTY_STITCH, hear(0, 8000)).commit, ...flushed.commit, ...next.commit].map((w) => w.text);
t('after a quiet flush the next window adds no repeats', new Set(joined).size === joined.length, joined);

t('final commits the whole last window', stitchChunk(EMPTY_STITCH, hear(0, 3000), true).state.pending.length === 0);
t('an empty window commits nothing', stitchChunk(EMPTY_STITCH, { startMs: 0, durationMs: 8000, words: [] }).commit.length === 0);

const line = lineOf([{ start: 100, end: 300, text: 'Hello' }, { start: 300, end: 500, text: ',' }, { start: 600, end: 900, text: 'team.' }]);
t('a line has the first start, last end and joined text', line?.startMs === 100 && line.endMs === 900 && line.text === 'Hello, team.', line);
t('no words, no line', lineOf([]) === null);

process.stdout.write(`\n${failed ? `${failed} failed` : 'all passed'}\n`);
process.exit(failed ? 1 : 0);
