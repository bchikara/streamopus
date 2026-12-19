// Standalone check for chapter detection, titles and the edit rules.
//
//   run (from backend/):  node_modules/.bin/ts-node --transpile-only src/services/__checks__/chapters.check.ts
//
// Builds takes with known topic changes and asserts what the Library relies on:
// boundaries near the real changes and always on a sentence start, the first
// chapter at 0:00, the minimum length and the cap, no chapters for short or
// one-topic takes, named marks forcing a chapter, unnamed marks tipping a
// close call, a conversation's boundary landing on the turn that changes the
// subject, titles from the words said, and the rules an edited list must keep.

import { segmentChapters, limitsFor, type ChapterSegment } from '../chapterDetectionService';
import { checkChapterEdits, generateChapters, snapToWordStart } from '../chapterGenerator';
import { buildSentences } from '../chapterText';
import { keyPhraseTitler, type ChapterTitler } from '../chapterTitler';
import type { ITranscriptWord } from '../../models/Transcript';

const TOPICS: Record<string, string[]> = {
  pasta: [
    'Let\'s talk about cooking fresh pasta at home.',
    'Fresh pasta needs flour and eggs and a little olive oil.',
    'You knead the pasta dough until the dough feels smooth.',
    'Then the pasta dough rests before you roll the dough thin.',
    'Boil the fresh pasta in salted water for two minutes.',
    'A simple tomato sauce with garlic suits fresh pasta well.',
  ],
  bikes: [
    'What makes a bicycle chain wear out?',
    'A bicycle chain stretches as the rivets inside the chain wear.',
    'You measure the bicycle chain with a cheap chain gauge.',
    'A worn chain damages the cassette and the chainring teeth.',
    'Clean the chain and add lubricant after every wet ride.',
    'Replacing the chain early saves the cassette on your bicycle.',
  ],
  taxes: [
    'Okay, the freelance tax return is the part everyone fears.',
    'A freelance tax return starts with your income and your invoices.',
    'Keep every receipt because expenses reduce the tax you owe.',
    'Quarterly tax payments avoid a penalty on the tax return.',
    'An accountant checks the deductions on your freelance tax return.',
    'File the tax return before the deadline to avoid interest.',
  ],
  stars: [
    'Finally, a small telescope shows you the planets and the moon.',
    'With a telescope Jupiter shows four moons and cloud bands.',
    'Saturn and its rings look sharp in a small telescope.',
    'Dark skies matter more than the size of the telescope.',
    'Let your eyes adapt before looking for faint galaxies.',
    'A star chart helps you find planets and galaxies at night.',
  ],
  coffee: [
    'Now, brewing espresso depends on the grind and the pressure.',
    'A fine grind slows the espresso and a coarse grind speeds it.',
    'Weigh the coffee beans and the espresso shot every morning.',
    'Fresh coffee beans give the espresso a thick golden crema.',
    'Steam the milk until the jug feels hot for a latte.',
    'Clean the espresso machine so old coffee oil does not build up.',
  ],
};

interface Built { words: ITranscriptWord[]; duration: number; changes: number[] }

/** A take: each part is a topic said `rounds` times over by one speaker, at 150 words a minute. */
function build(parts: Array<{ topic: string; rounds: number; speaker?: string }>): Built {
  const words: ITranscriptWord[] = [];
  const changes: number[] = [];
  const per = 60 / 150;
  let t = 0;
  for (const p of parts) {
    if (t > 0) changes.push(Number(t.toFixed(3)));
    for (let r = 0; r < p.rounds; r++) {
      for (const sentence of TOPICS[p.topic]) {
        for (const w of sentence.split(' ')) {
          words.push({ start: Number(t.toFixed(3)), end: Number((t + per * 0.9).toFixed(3)), text: w, confidence: 0.95, ...(p.speaker ? { speaker: p.speaker } : {}) });
          t += per;
        }
        t += 0.3;
      }
    }
  }
  return { words, duration: Number(t.toFixed(2)), changes };
}

const fails: string[] = [];
const check = (ok: boolean, message: string) => { if (!ok) fails.push(message); };
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

async function main(): Promise<void> {
  // ── four topics, about 80 s each ────────────────────────────────────────────
  const four = build([{ topic: 'pasta', rounds: 3 }, { topic: 'bikes', rounds: 3 }, { topic: 'taxes', rounds: 3 }, { topic: 'stars', rounds: 3 }]);
  const made = await generateChapters(four.words, four.duration);
  console.log(`four topics, ${clock(four.duration)}, real changes at ${four.changes.map(clock).join(', ')}`);
  made.chapters.forEach((c) => console.log(`  ${clock(c.startSec)} ${c.title}`));

  const limits = limitsFor(four.duration);
  const starts = made.chapters.map((c) => c.startSec);
  const sentenceStarts = new Set(buildSentences(four.words).map((s) => Number(s.startSec.toFixed(3))));
  check(made.chapters.length === 4, `expected 4 chapters, got ${made.chapters.length}`);
  check(starts[0] === 0, 'first chapter must start at 0:00');
  check(four.changes.every((c) => starts.some((s) => near(s, c, 10))), 'a real topic change has no chapter within 10 s');
  check(starts.slice(1).every((s) => sentenceStarts.has(s)), 'a chapter starts in the middle of a sentence');
  check(starts.every((s, i) => i === 0 || s - starts[i - 1] >= limits.minChapterSec), 'a chapter is shorter than the minimum');
  check(made.chapters.length <= limits.maxChapters, 'more chapters than the cap');
  check(JSON.stringify(await generateChapters(four.words, four.duration)) === JSON.stringify(made), 'not deterministic');

  // ── titles ─────────────────────────────────────────────────────────────────
  const titles = made.chapters.map((c) => c.title);
  check(/pasta/i.test(titles[0] ?? ''), `stated topic not used as title: "${titles[0]}"`);
  check(titles[1] === 'What makes a bicycle chain wear out?', `opening question not used as title: "${titles[1]}"`);
  check(/tax/i.test(titles[2] ?? ''), `key phrase title misses the topic: "${titles[2]}"`);
  check(/telescope/i.test(titles[3] ?? ''), `key phrase title misses the topic: "${titles[3]}"`);
  check(titles.every((t) => t.length > 0 && t.length <= 100 && t[0] === t[0].toUpperCase()), 'a title is empty, too long or not capitalised');
  check(new Set(titles).size === titles.length, 'two chapters share a title');

  // The title step can be replaced (a language model later) without touching detection.
  const other: ChapterTitler = { name: 'test', titles: (segments: ChapterSegment[]) => Promise.resolve(segments.map((s) => `T${s.index}`)) };
  const retitled = await generateChapters(four.words, four.duration, [], other);
  check(retitled.chapters.map((c) => c.title).join() === 'T0,T1,T2,T3', 'a custom titler is not used');
  check(retitled.chapters.map((c) => c.startSec).join() === starts.join(), 'a custom titler changed the boundaries');

  // ── no chapters when there is nothing to split ──────────────────────────────
  const short = build([{ topic: 'pasta', rounds: 1 }, { topic: 'bikes', rounds: 1 }]);
  check((await generateChapters(short.words, short.duration)).skipped === 'too-short', 'a short take should have no chapters');
  check((await generateChapters([], 300)).skipped === 'no-speech', 'an empty transcript should say no-speech');
  const one = build([{ topic: 'pasta', rounds: 12 }]);
  const oneMade = await generateChapters(one.words, one.duration);
  check(oneMade.chapters.length === 0 && oneMade.skipped === 'one-topic', `a one-topic take got ${oneMade.chapters.length} chapters`);

  // ── the cap, and an unnamed mark tipping which change is kept ───────────────
  const five = build([{ topic: 'pasta', rounds: 2 }, { topic: 'bikes', rounds: 2 }, { topic: 'taxes', rounds: 2 }, { topic: 'stars', rounds: 2 }, { topic: 'coffee', rounds: 2 }]);
  const cap = limitsFor(five.duration).maxChapters;
  const plain = segmentChapters(five.words, five.duration);
  check(plain.segments.length <= cap, 'cap not respected');
  const missed = five.changes.find((c) => !plain.segments.some((s) => near(s.startSec, c, 10)));
  if (missed === undefined) console.log('  (five topics: every change kept, nothing for a mark to tip)');
  else {
    const tipped = segmentChapters(five.words, five.duration, [{ atSec: missed + 2 }]);
    check(tipped.segments.some((s) => near(s.startSec, missed, 10)), `an unnamed mark at ${clock(missed)} did not tip the boundary there`);
    check(tipped.segments.every((s) => s.source !== 'mark'), 'an unnamed mark must not force a chapter');
  }
  const noTopic = segmentChapters(one.words, one.duration, [{ atSec: 150 }]);
  check(noTopic.segments.length === 0, 'an unnamed mark alone made a chapter in a one-topic take');

  // ── a named mark always starts a chapter, on a sentence start, with its name ─
  const named = await generateChapters(one.words, one.duration, [{ atSec: 150, label: 'the resting trick' }]);
  const markChapter = named.chapters.find((c) => c.source === 'mark');
  const oneStarts = new Set(buildSentences(one.words).map((s) => Number(s.startSec.toFixed(3))));
  check(Boolean(markChapter), 'a named mark did not start a chapter');
  check(markChapter?.title === 'The resting trick', `named mark title wrong: "${markChapter?.title}"`);
  check(Boolean(markChapter) && markChapter!.startSec <= 155 && markChapter!.startSec >= 130 && oneStarts.has(markChapter!.startSec), 'named mark chapter not on a sentence start near the mark');
  check(named.chapters[0].startSec === 0, 'a take with a named mark must still start at 0:00');

  // ── conversation: the boundary lands on the turn that changes the subject ───
  const talk = build([
    { topic: 'pasta', rounds: 3, speaker: 'Maya' }, { topic: 'bikes', rounds: 1, speaker: 'Sam' }, { topic: 'bikes', rounds: 2, speaker: 'Maya' },
    { topic: 'taxes', rounds: 1, speaker: 'Sam' }, { topic: 'taxes', rounds: 2, speaker: 'Maya' },
  ]);
  const talkMade = segmentChapters(talk.words, talk.duration);
  const turnStarts = talk.changes.filter((_, i) => i === 0 || i === 2);
  check(turnStarts.every((c) => talkMade.segments.some((s) => near(s.startSec, c, 0.5))), `conversation boundaries ${talkMade.segments.map((s) => clock(s.startSec)).join(', ')} not on the turns at ${turnStarts.map(clock).join(', ')}`);

  // ── the rules an edited list must keep ─────────────────────────────────────
  const w = four.words;
  const ok = checkChapterEdits([{ start: 120.2, title: '  Second   part ' }, { start: 0, title: 'Intro' }], four.duration, w);
  check(ok.ok && ok.chapters[0].title === 'Intro' && ok.chapters[1].title === 'Second part', 'edits not sorted or titles not cleaned');
  check(ok.ok && w.some((x) => x.start === ok.chapters[1].startSec), 'an edited start was not snapped to a word start');
  const first = checkChapterEdits([{ start: 30, title: 'Only' }], four.duration, w);
  check(first.ok && first.chapters[0].startSec === 0, 'the first chapter must be moved to 0:00');
  check(!checkChapterEdits([{ start: 0, title: 'A' }, { start: 4, title: 'B' }], four.duration, w).ok, 'chapters 4 s apart were accepted');
  check(!checkChapterEdits([{ start: 0, title: '  ' }], four.duration, w).ok, 'an empty title was accepted');
  check(!checkChapterEdits([{ start: 0, title: 'A' }, { start: four.duration + 5, title: 'B' }], four.duration, w).ok, 'a chapter after the end was accepted');
  check(!checkChapterEdits({ start: 0 }, four.duration, w).ok, 'a non-list was accepted');
  check(!checkChapterEdits([{ start: -1, title: 'A' }], four.duration, w).ok, 'a negative time was accepted');
  // A word starting just before the 10 s mark must not turn a list typed exactly 10 s apart into a refusal.
  const closeWords: ITranscriptWord[] = [9.98, 15.2, 19.97].map((start) => ({ start, end: start + 0.3, text: 'word', confidence: 0.9 }));
  const apart = checkChapterEdits([{ start: 0, title: 'A' }, { start: 10, title: 'B' }, { start: 20, title: 'C' }], 30, closeWords);
  check(apart.ok && apart.chapters.map((c) => c.startSec).join() === '0,10,20', 'a list 10 s apart was refused or snapped closer than 10 s');
  const roomy = checkChapterEdits([{ start: 0, title: 'A' }, { start: 15, title: 'B' }], 30, closeWords);
  check(roomy.ok && roomy.chapters[1].startSec === 15.2, 'a start with room around it was not snapped to the word');
  const emptied = checkChapterEdits([], four.duration, w);
  check(emptied.ok && emptied.chapters.length === 0, 'removing every chapter must be allowed');
  check(snapToWordStart(500, w) === 500, 'a time far from any word must stay where it is');
  // Starts asked exactly 10 s apart are kept when the nearest words (before or after) would break the gap.
  const tight: typeof w = [{ text: 'so', start: 9.993, end: 10.08 }, { text: 'then', start: 10.4, end: 10.6 }, { text: 'next', start: 19.97, end: 20.2 }];
  const gapKept = checkChapterEdits([{ start: 0, title: 'A' }, { start: 10, title: 'B' }, { start: 20, title: 'C' }], 30, tight);
  check(gapKept.ok && gapKept.chapters[1].startSec === 10 && gapKept.chapters[2].startSec === 20, `a start 10 s after the last was refused or moved under the gap: ${JSON.stringify(gapKept)}`);
  check(snapToWordStart(10, tight, 10) === 10.4, 'the snap must skip a word start below its lower bound');
  check(keyPhraseTitler.name.length > 0, 'titler has no name');

  console.log();
  if (fails.length) { fails.forEach((f) => console.log(`FAIL ${f}`)); process.exit(1); }
  console.log(`ALL PASS (${made.chapters.length} chapters on the four-topic take)`);
}

void main();
