// Standalone check for the clean-up detection (utils/cleanupDetect.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/cleanup-detect.check.ts
//
// Fillers: a labelled set of sentences written the way speech-to-text writes
// them, with real fillers and the look-alikes that must be left alone; the
// check prints precision and recall and fails under the bar. Silences: a
// made-up two-person take (noise floor, speech, a click, soft speech the
// waveform misses, a word stretched over a pause).

import { findFillers, findSilences, quietLevel, type CleanupWord } from '../cleanupDetect';
import { dropCrosstalk, findRetakes } from '../retakeDetect';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

/** Words 0.3 s long, back to back; "|" is a one-second pause, "/" a 0.3 s one, "A:" / "B:" switch speaker. A word in [brackets] is a filler that must be flagged. */
function say(line: string): { words: CleanupWord[]; want: number[] } {
  const words: CleanupWord[] = [];
  const want: number[] = [];
  let at = 0;
  let speaker: string | undefined;
  for (const raw of line.split(/\s+/)) {
    if (raw === '|') { at += 1; continue; }
    if (raw === '/') { at += 0.3; continue; }
    if (/^[AB]:$/.test(raw)) { speaker = raw[0]; continue; }
    const marked = raw.startsWith('[');
    const text = raw.replace(/^\[|\]([,.?!]*)$/g, '$1').replace(/\]/, '');
    if (marked) want.push(words.length);
    words.push({ start: Math.round(at * 100) / 100, end: Math.round((at + 0.3) * 100) / 100, text, ...(speaker ? { speaker } : {}) });
    at += 0.3;
  }
  return { words, want };
}

const LINES = [
  // hesitation sounds
  'So, [um], I think we should start.', 'It was, [uh], kind of late.', 'And then [er] we left the office.', '[Hmm], that is a good question, honestly.',
  'We built it in, [uhm], two weeks.', 'The answer is [ah] forty two.', 'I was [umm] not sure about it.', '[Uh], yeah, exactly that.',
  '[Um] so the first thing is speed.', 'It costs, [erm], about nine dollars.', 'They said, [uhh], no to us.', 'Well [um] [uh] I guess so.',
  // you know / I mean, set apart
  'It was, [you] [know], a hard year for us.', 'And, [you] [know], people change over time.', '[I] [mean], it works fine most days.', 'It is, [I] [mean], not bad at all.',
  'We tried, [you] [know], everything we could.', 'So / [you] [know] / we shipped it anyway.', 'Honestly, [I] [mean], who does that?', 'The thing is, [you] [know], nobody asked.',
  // like, set apart on both sides
  'It was, [like], really loud in there.', 'And she was, [like], no way.', 'We had, [like], ten people there.', 'He goes, [like], every single day.', 'It took / [like] / a whole month.',
  // stutters
  'I went to [the] the store today.', '[I] [I] I think that is right.', 'We need [to] to fix this soon.', 'It was [a] a mess back then.', '[And] and then it broke again.',
  '[I,] I do not agree with that.', 'So [we] we decided to wait.', '[The,] the point is simple.', 'That is [what] what I told him.', 'Because [it] it never worked.',
  // look-alikes that must NOT be flagged
  'Do you know what time it is?', 'As you know the launch slipped.', 'You know how it goes with deadlines.', 'I know you know the answer.', 'Did you know, he left already.',
  'That is what I mean by fast.', 'I mean it this time.', 'Do you see what I mean?', 'I mean every word of it.', 'What I mean, really, is speed.',
  'I like this one a lot.', 'It looks like rain today.', 'She is like her mother.', 'Things like that happen here.', 'I would like, if possible, a refund.',
  'It felt like, honestly, a dream.', 'Like I said, we are done.', 'People like you and me.', 'What was it like, back then?', 'Just like that, it ended.',
  'It was very very good.', 'No no, that is wrong.', 'I had had enough of it.', 'I think that that is fine.', 'You send data to it, it replies.',
  'Yeah yeah, I heard you.', 'It is so so close now.', 'Bye bye, see you soon.', 'We met in two thousand ten, ten years ago.', 'He said go. Go where?',
  'It is kind of a mess.', 'That sort of thing matters.', 'Her name is Uma.', 'An error occurred there.',
  'A: Are you ready? | B: Um. | A: Good, then we start.', 'A: Did it work? B: Hmm. A: I will take that as no.', '| Uh. | Then silence again.',
  'A: Is it done? B: You know, | A: Go on.',
];

let truePos = 0;
let falsePos = 0;
let missed = 0;
const wrong: string[] = [];
for (const line of LINES) {
  const { words, want } = say(line);
  const got = new Set<number>();
  for (const f of findFillers(words)) for (let i = f.wordIndex; i < f.wordIndex + f.wordCount; i++) got.add(i);
  for (const i of got) { if (want.includes(i)) truePos++; else { falsePos++; wrong.push(`flagged "${words[i].text}" in: ${line}`); } }
  for (const i of want) if (!got.has(i)) { missed++; wrong.push(`missed "${words[i].text}" in: ${line}`); }
}
const precision = truePos / Math.max(1, truePos + falsePos);
const recall = truePos / Math.max(1, truePos + missed);
process.stdout.write(`fillers on ${LINES.length} labelled lines: ${truePos} right, ${falsePos} wrong, ${missed} missed; precision ${(precision * 100).toFixed(1)}%, recall ${(recall * 100).toFixed(1)}%\n`);
for (const w of wrong) process.stdout.write(`  ${w}\n`);
check(precision >= 0.97, 'filler precision at least 97%', precision);
check(recall >= 0.9, 'filler recall at least 90%', recall);

const one = say('It is, [you] [know], fine.');
const f = findFillers(one.words);
check(f.length === 1 && f[0].wordIndex === 2 && f[0].wordCount === 2 && f[0].kind === 'filler' && f[0].text === 'you know,' && f[0].id === 'f-2', 'a phrase is one suggestion of two words', f);
check(findFillers(say('I went to the the store.').words)[0]?.kind === 'repeat', 'a stutter is a repeat');
check(findFillers(say('It is kind of a mess.').words).length === 0 && findFillers(say('It is kind of a mess.').words, { hedges: true }).length === 1, 'hedges only when asked');
check(findFillers(say('A: So [um] yes.').words)[0]?.speaker === 'A', 'the speaker is carried');

// Silences. 100 peaks a second; 60 s; noise floor 3, speech 120.
function track(spans: Array<[number, number, number?]>, floor = 3, seconds = 60): Uint8Array {
  const p = new Uint8Array(seconds * 100).fill(floor);
  for (const [a, b, level] of spans) p.fill(level ?? 120, Math.round(a * 100), Math.round(b * 100));
  return p;
}
const host = track([[2, 10], [14, 20], [30, 30.02], [40, 50]]);
const guest = track([[10.5, 13], [22, 23]], 8);
check(Math.abs(quietLevel(host) - 7) < 0.01, 'quiet line sits over the noise floor', quietLevel(host));
check(quietLevel(guest) > quietLevel(host), 'a noisier track gets a higher line', quietLevel(guest));
check(quietLevel(new Uint8Array(1000)) === 255 && quietLevel(track([], 1)) === 255, 'a track with no sound is quiet throughout');
const words: CleanupWord[] = [{ start: 25, end: 25.4, text: 'soft' }, { start: 49.5, end: 53, text: 'stretched.' }];
const found = findSilences([host, guest], words, { duration: 60, minSilence: 1.2, keep: 0.4 });
const shape = found.map((s) => `${s.start}-${s.end}`).join(' ');
check(shape === '0-1.9 20.1-21.9 23.1-25 25.4-39.9 50.1-60', 'silences: everyone quiet, words respected, click ignored, stretched word allowed', shape);
check(found[0].cutStart === 0 && found[0].cutEnd === 1.7, 'nothing is kept before the take starts', found[0]);
check(found[1].cutStart === 20.3 && found[1].cutEnd === 21.7, 'the pause to keep is split on both sides', found[1]);
check(found[4].cutEnd === 60, 'nothing is kept after the take ends', found[4]);
check(findSilences([host], words, { duration: 60, minSilence: 1.2, keep: 0.4 }).some((s) => s.start === 10.1), 'one person alone: their own pauses count');
check(!shape.includes('10.1'), 'a pause while the other person talks is not a silence');
check(findSilences([host, guest], words, { duration: 60, minSilence: 3, keep: 0.4 }).length === 2, 'minSilence filters');
check(findSilences([], words, { duration: 60 }).length === 0, 'no tracks, no silences');

// Retakes: the earlier attempt of a sentence said again is suggested, the last one kept.
const retakeOf = (line: string) => { const { words: w } = say(line); return findRetakes(w).map((r) => r.text).join(' | '); };
check(retakeOf('So the main thing is— So the main thing we learned is speed.') === 'So the main thing is—', 'a false start is a retake', retakeOf('So the main thing is— So the main thing we learned is speed.'));
check(retakeOf('We shipped it in | We shipped it in two weeks.') === 'We shipped it in', 'a pause ends an attempt too');
check(retakeOf('The idea was. The idea was. The idea was simple, really.') === 'The idea was. | The idea was.', 'two dropped attempts, the last kept');
check(retakeOf('Never say never. Never say never.') === '', 'said twice on purpose is kept');
check(retakeOf('I think so. I think we should go now.') === '', 'a sentence that starts alike but says something else is kept');
check(retakeOf('A: So the plan is | B: So the plan is fine by me.') === '', 'another speaker is never a retake');
check(retakeOf('We went to the shop. Then we went home after that.') === '', 'different sentences are not retakes');
check(retakeOf('It was the best. | | | | | | | | | It was the best year ever.') === '', 'attempts far apart are not retakes');

// Never cut into somebody else's words.
const talk: CleanupWord[] = [
  { start: 0, end: 0.4, text: 'So,', speaker: 'A' }, { start: 0.5, end: 0.8, text: 'um,', speaker: 'A' }, { start: 0.9, end: 1.3, text: 'yes', speaker: 'A' },
  { start: 0.6, end: 1.0, text: 'right', speaker: 'B' }, { start: 2, end: 2.3, text: 'uh,', speaker: 'A' }, { start: 2.4, end: 2.8, text: 'okay.', speaker: 'A' },
];
const suggested = findFillers(talk);
check(suggested.length === 2, 'both fillers found before the crosstalk rule', suggested.map((f) => f.text));
const safe = dropCrosstalk(suggested, talk);
check(safe.length === 1 && safe[0].text === 'uh,', 'a filler said while someone else talks is left out', safe.map((f) => f.text));

// Two hours, four people: fast enough to answer a request.
const long = Array.from({ length: 4 }, (_, k) => { const p = new Uint8Array(7200 * 100).fill(2); for (let i = k * 300; i < p.length; i += 1500) p.fill(110, i, Math.min(p.length, i + 280)); return p; });
const started = Date.now();
const many = findSilences(long, [], { duration: 7200, minSilence: 1.2, keep: 0.4 });
const ms = Date.now() - started;
process.stdout.write(`two hours, four people: ${many.length} silences in ${ms} ms\n`);
check(ms < 500 && many.length > 100, 'a two-hour take is fast', ms);

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
