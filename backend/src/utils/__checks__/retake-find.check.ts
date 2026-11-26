// Standalone check for Find retakes and Tighten (utils/retakeFind.ts, utils/tightenFind.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/retake-find.check.ts
//
// Synthetic transcripts written the way speech-to-text writes them: a
// restart, a paragraph said twice after a cue phrase, a chain of three
// attempts, cue phrases alone, K marks, the look-alikes that must be left
// alone (a chorus, "very very", parallel phrasing, a question repeated by
// another speaker), keeper choice, slow stretches, crosstalk, and a one-hour
// transcript under the time budget.

import { findRetakeGroups, type RetakeGroup } from '../retakeFind';
import { findDull } from '../tightenFind';
import type { CleanupWord } from '../cleanupDetect';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

/** Words 0.3 s each, back to back. "|" is a 1 s pause, "/" a 0.6 s one, "A:" / "B:" switch speaker, "~" a 0.15 s gap. */
function say(line: string, from = 0, wordSec = 0.3): CleanupWord[] {
  const out: CleanupWord[] = [];
  let at = from;
  let speaker = 'A';
  for (const raw of line.split(/\s+/).filter(Boolean)) {
    if (raw === '|') { at += 1; continue; }
    if (raw === '/') { at += 0.6; continue; }
    if (raw === '~') { at += 0.15; continue; }
    if (/^[AB]:$/.test(raw)) { speaker = raw[0]; continue; }
    out.push({ start: Math.round(at * 1000) / 1000, end: Math.round((at + wordSec) * 1000) / 1000, text: raw, speaker });
    at += wordSec;
  }
  return out;
}
const text = (w: CleanupWord[], from: number, to: number) => w.slice(from, to + 1).map((x) => x.text).join(' ');
const keptText = (w: CleanupWord[], g: RetakeGroup) => text(w, g.attempts[g.keeper].from, g.attempts[g.keeper].to);

// 1. A restart broken off with a dash: earlier attempt found, later kept.
{
  const w = say('So the thing is— so the thing is, we shipped it on Friday. Then we rested.');
  const g = findRetakeGroups(w);
  check(g.length === 1, 'restart: one group', g.length);
  check(g[0]?.attempts.length === 2 && g[0].keeper === 1, 'restart: two attempts, last kept', g[0]);
  check(g[0] && text(w, g[0].attempts[0].from, g[0].attempts[0].to) === 'So the thing is—', 'restart: earlier attempt is the false start', g[0]?.attempts[0]);
  check(g[0]?.reason === 'restart' && g[0].confidence === 'high', 'restart: reason and confidence', g[0]);
}

// 2. A restart separated by a comma (how Whisper writes it) with a hesitation.
{
  const w = say('I think we should, um, I think we should move the launch to May.');
  const g = findRetakeGroups(w);
  check(g.length === 1 && text(w, g[0].attempts[0].from, g[0].attempts[0].to) === 'I think we should,', 'comma restart: earlier attempt found', g[0]?.attempts);
  check(g[0]?.attempts[1].from === 5, 'comma restart: the hesitation sits between the attempts (cut with the earlier one)', g[0]?.attempts);
}

// 3. A whole paragraph said twice after "let me try that again".
{
  const para = 'Our first product was a recording tool for teachers. It let them record a lesson once and share it with every class. Most of them used it on phones.';
  const w = say(`${para} | Okay, let me try that again. | ${para} | B: Great.`);
  const g = findRetakeGroups(w);
  check(g.length === 1, 'paragraph: one group', g.length);
  check(g[0]?.reason === 'cue' && g[0].cue === 'let me try that again', 'paragraph: cue phrase recorded', g[0]);
  check(g[0] && g[0].attempts[0].from === 0 && g[0].keeper === 1, 'paragraph: first copy is the one to cut', g[0]?.attempts);
  check(g[0] && keptText(w, g[0]).startsWith('Our first product') && keptText(w, g[0]).endsWith('phones.'), 'paragraph: whole second copy kept', g[0] && keptText(w, g[0]));
}

// 4. A chain of three attempts: the last complete one is kept.
{
  const w = say('The reason we built it— | the reason we built it was... | the reason we built it was simple: people asked. And then more.');
  const g = findRetakeGroups(w);
  check(g.length === 1 && g[0].attempts.length === 3, 'chain: three attempts in one group', g.map((x) => x.attempts.length));
  check(g[0]?.keeper === 2, 'chain: last complete kept', g[0]?.keeper);
}

// 5. Keeper: the later attempt breaks off and the speaker moves on, so the complete earlier one is kept.
{
  const para = 'We moved the whole team to the new office in March this year.';
  const w = say(`${para} | Let me start again. | We moved the whole team to the new—`);
  const g = findRetakeGroups(w);
  check(g.length === 1 && g[0].keeper === 0, 'keeper: complete earlier attempt kept over a broken-off later one', g[0]);
}

// 6. Cue phrase alone, rephrased (low similarity): still offered, as medium.
{
  const w = say('The pricing is basically tiered by usage. | Sorry, let me rephrase that. | We charge per hour of recording you store.');
  const g = findRetakeGroups(w);
  check(g.length === 1 && g[0].reason === 'cue' && g[0].confidence === 'medium', 'cue only: offered as medium', g[0]);
  check(g[0] && keptText(w, g[0]).startsWith('We charge'), 'cue only: the rephrased sentence kept', g[0] && keptText(w, g[0]));
}

// 7. "Take two" inside a sentence is not a cue.
{
  const w = say('You should take two eggs and whisk them well. Then add flour.');
  check(findRetakeGroups(w).length === 0, 'cue look-alike: "take two eggs" left alone');
}

// 8. A K mark makes a looser repeat count; without it, it does not.
{
  const w = say('This is the part where we talk about growth and money. | This is the part where we explain how growth works for small teams.');
  const markAt = w[11].start;
  check(findRetakeGroups(w).length === 0, 'mark: loose complete repeat left alone without a mark');
  const g = findRetakeGroups(w, { marks: [markAt] });
  check(g.length === 1 && g[0].reason === 'mark', 'mark: found with a K mark near the restart', g[0]);
}

// 9. False positives that must be left alone.
{
  const chorus = 'We will rock you. We will rock you. We will rock you. We will rock you.';
  check(findRetakeGroups(say(chorus)).length === 0, 'chorus: short refrain left alone');
  const longChorus = 'Oh we are going home tonight across the river. | Oh we are going home tonight across the river. | Oh we are going home tonight across the river.';
  check(findRetakeGroups(say(longChorus)).length === 0, 'chorus: long refrain said three times left alone');
  check(findRetakeGroups(say('It was very very very good, really really good.')).length === 0, 'very very: left alone');
  check(findRetakeGroups(say('The more you practise, the more you learn about it.')).length === 0, 'parallel phrasing: left alone');
  check(findRetakeGroups(say('Never again. Never again.')).length === 0, 'said twice on purpose: left alone');
  const echo = say('A: What made you start the company? B: What made me start the company? Honestly, boredom.');
  check(findRetakeGroups(echo).length === 0, 'another speaker repeating a question: left alone');
  const far = say('So the thing is— ', 0).concat(say('so the thing is, we shipped it.', 200));
  check(findRetakeGroups(far).length === 0, 'outside the window: left alone');
  const talk = say('A: So the thing is— B: Hold on, before you go on, can I just ask you something about that? A: so the thing is, we shipped it.');
  check(findRetakeGroups(talk).length === 0, 'a real reply between attempts: left alone');
}

// 10. Tighten: a slow, pause-heavy minute is found with only medium pauses cut; brisk speech is not.
{
  const slowLine = Array.from({ length: 40 }, (_, k) => `word${k} / ~`).join(' ');
  const brisk = Array.from({ length: 200 }, (_, k) => `fast${k}`).join(' ');
  const w = say(`${brisk} | ${slowLine} | ${brisk}`);
  const d = findDull(w, { duration: w[w.length - 1].end + 1 });
  const slow = d.filter((x) => x.kind === 'slow');
  check(slow.length === 1, 'tighten: one slow stretch', d.map((x) => [x.kind, x.start, x.end]));
  const s = slow[0];
  check(s && s.wpm < 105 && s.saves >= 1.5, 'tighten: slow wpm and savings', s && { wpm: s.wpm, saves: s.saves });
  const touchesWord = s?.cuts.some((c) => w.some((x) => x.end > c.start && x.start < c.end));
  check(s !== undefined && !touchesWord, 'tighten: no cut touches a word');
  const leftOver = (c: { start: number; end: number }) => {
    const before = w.filter((x) => x.end <= c.start).pop();
    const after = w.find((x) => x.start >= c.end);
    return before && after ? after.start - before.end - (c.end - c.start) : -1;
  };
  check(s !== undefined && s.cuts.every((c) => Math.abs(leftOver(c) - 0.3) < 0.002), 'tighten: pauses shortened to a beat, not removed', s?.cuts.map(leftOver));
  const levels = new Uint8Array(Math.ceil((w[w.length - 1].end + 1) * 100)).fill(2);
  for (const x of w) for (let k = Math.floor(x.start * 100); k < x.end * 100; k++) levels[k] = 200;
  if (s) for (const c of s.cuts) for (let k = Math.floor(c.start * 100) - 10; k < c.end * 100 + 10; k++) levels[k] = 180;
  const withLaughs = findDull(w, { duration: w[w.length - 1].end + 1, levels });
  check(withLaughs.every((x) => x.kind !== 'slow'), 'tighten: pauses with sound (laughter) are left alone', withLaughs.map((x) => x.saves));
}

// 11. Crosstalk: two people murmuring over each other for 12 s, low level.
{
  const words: CleanupWord[] = say('Welcome back to the show everyone. Today we talk about money.');
  const t0 = 10;
  for (let k = 0; k < 24; k++) {
    words.push({ start: t0 + k * 0.5, end: t0 + k * 0.5 + 0.45, text: `a${k}`, speaker: 'A' });
    words.push({ start: t0 + k * 0.5 + 0.1, end: t0 + k * 0.5 + 0.5, text: `b${k}`, speaker: 'B' });
  }
  words.push(...say('Right, back to the topic of money and how we price.', 24));
  words.sort((x, y) => x.start - y.start);
  const duration = 30;
  const levels = new Uint8Array(duration * 100).fill(2);
  for (const x of words) for (let k = Math.floor(x.start * 100); k < x.end * 100; k++) levels[k] = x.start >= t0 && x.start < t0 + 12 ? 40 : 200;
  const d = findDull(words, { duration, levels }).filter((x) => x.kind === 'crosstalk');
  check(d.length === 1, 'crosstalk: one stretch', d.map((x) => [x.start, x.end]));
  const x = d[0];
  check(x && x.cuts.length === 1 && x.cuts[0].start >= t0 + 2 && x.cuts[0].end <= t0 + 12 - 1.9, 'crosstalk: first and last seconds kept', x?.cuts);
  const clipped = x?.cuts.some((c) => words.some((w) => (w.start < c.start && w.end > c.start) || (w.start < c.end && w.end > c.end)));
  check(x !== undefined && !clipped, 'crosstalk: cut on word edges');
  const loud = new Uint8Array(duration * 100).fill(200);
  check(findDull(words, { duration, levels: loud }).every((y) => y.kind !== 'crosstalk'), 'crosstalk: a loud lively exchange is left alone');
}

// 12. One hour: about 9,500 words, two speakers, retakes sprinkled in; both finders under the budget.
{
  const words: CleanupWord[] = [];
  let at = 0;
  const vocab = 'we the product team built customers record shows edit share price launch week growth story people tools moment camera sound'.split(' ');
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let planted = 0;
  while (at < 3600) {
    const speaker = rnd() < 0.5 ? 'A' : 'B';
    const n = 8 + Math.floor(rnd() * 14);
    const sentence = Array.from({ length: n }, () => vocab[Math.floor(rnd() * vocab.length)]);
    if (rnd() < 0.03) {
      for (const t of sentence.slice(0, 4)) { words.push({ start: at, end: at + 0.28, text: t, speaker }); at += 0.3; }
      words[words.length - 1].text += '—';
      at += 0.6;
      planted++;
    }
    sentence.forEach((t, k) => { words.push({ start: at, end: at + 0.28, text: k === n - 1 ? `${t}.` : t, speaker }); at += 0.3 + (rnd() < 0.1 ? 0.5 : 0); });
    at += 0.4 + rnd();
  }
  const t1 = performance.now();
  const g = findRetakeGroups(words);
  const t2 = performance.now();
  const d = findDull(words, { duration: at, levels: new Uint8Array(Math.ceil(at * 100)).fill(100) });
  const t3 = performance.now();
  process.stdout.write(`  one hour: ${words.length} words, ${planted} planted restarts, ${g.length} groups in ${(t2 - t1).toFixed(0)} ms, ${d.length} dull in ${(t3 - t2).toFixed(0)} ms\n`);
  check(t3 - t1 < 2000, 'one hour: under 2 s for both', t3 - t1);
  check(g.length >= planted * 0.9, 'one hour: planted restarts found', { found: g.length, planted });
}

process.stdout.write(`retake-find: ${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
