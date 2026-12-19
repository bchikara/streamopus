// Run: node --experimental-strip-types lib/edit/__checks__/captions.check.mjs
// The caption engine (lib/edit/captions.ts) and looks (lib/edit/captionLook.ts):
// cues never span a cut, follow reordered clips, respect line limits, timing
// limits, hidden words and manual fixes; text joins for scripts without
// spaces; animation states; SRT and VTT files.
// CAPTIONS_CHECK_TRANSCRIPT=<file.json, {words:[...]}> [CAPTIONS_CHECK_CUTS=n]
// also runs every preset in every format over that real transcript (with n
// random cuts) and prints the measured cue lengths and reading speeds.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const C = await import('../captions.ts');
const L = await import('../captionLook.ts');
const F = await import('../captionFixes.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const W = (list) => list.map(([start, end, text, speaker]) => ({ start, end, text, ...(speaker ? { speaker } : {}) }));
const cap = (style, extra = {}) => ({ on: true, style, ...extra });

/** Words every 0.3 s from `at`, texts from a sentence. */
function speech(text, at = 0, step = 0.3, len = 0.26) {
  return text.split(' ').map((w, i) => ({ start: +(at + i * step).toFixed(3), end: +(at + i * step + len).toFixed(3), text: w }));
}
const LONG = speech('So today I want to talk about the way we record podcasts at home, because most people get the basics wrong. The first thing is the room. A small room with soft things in it sounds better than a big empty one. The second thing is the microphone, and it matters less than you think. Put it close to your mouth and keep it there.');
const END = LONG[LONG.length - 1].end + 1;

/** Everything the engine promises, over one result. */
function invariants(name, cues, words, clips, captions, format) {
  const look = L.resolveLook(captions);
  const capChars = L.lineCapacity(look, format);
  const runs = C.runsOf(clips);
  const problems = [];
  cues.forEach((c, i) => {
    const r = runs[c.run];
    const runTo = r.from + r.end - r.start;
    if (c.start < r.from - 0.001 || c.end > runTo + 0.001) problems.push(`cue ${i} leaves its run`);
    for (const l of c.lines) for (const w of l.words) { const x = words[w.index]; const len = x.end - x.start; const kept = Math.min(x.end, r.end) - Math.max(x.start, r.start); if (len > 0 ? kept < len / 2 - 0.001 : x.start < r.start - 0.001 || x.start >= r.end) problems.push(`cue ${i} word from another run`); }
    if (c.lines.length > look.lines) problems.push(`cue ${i} has ${c.lines.length} lines`);
    for (const l of c.lines) {
      if (l.words.length > 1 && l.width > capChars) problems.push(`cue ${i} line too wide ${l.width}>${capChars}`);
      if (look.maxWords && l.words.length > look.maxWords) problems.push(`cue ${i} too many words`);
    }
    if (c.end - c.start > C.MAX_CUE_SEC + 0.001) problems.push(`cue ${i} too long`);
    if (!(c.end > c.start)) problems.push(`cue ${i} empty`);
    if (i > 0 && c.start < cues[i - 1].end - 0.0005) problems.push(`cue ${i} overlaps`);
  });
  t(`${name}: limits hold, no cue spans a cut`, problems.length === 0, problems.slice(0, 3).join('; '));
}

// --- basic packing on one run
let cues = C.buildCues(LONG, [{ start: 0, end: END }], cap('clean'), 'landscape');
invariants('clean landscape', cues, LONG, [{ start: 0, end: END }], cap('clean'), 'landscape');
t('every kept word is captioned once, in order', cues.flatMap((c) => c.lines.flatMap((l) => l.words.map((w) => w.index))).join() === LONG.map((_, i) => i).join());
t('a sentence end ends the cue', cues.some((c) => /wrong\.$/.test(c.text)) && cues.some((c) => c.text.startsWith('The first thing')));
t('no line ends on an article or preposition', cues.every((c) => c.lines.every((l, k) => k === c.lines.length - 1 && c === cues[cues.length - 1] ? true : !/ (the|a|to|of|in)$/i.test(l.text))), cues.map((c) => c.text.replace('\n', ' | ')).join(' / '));
t('deterministic', JSON.stringify(C.buildCues(LONG, [{ start: 0, end: END }], cap('clean'), 'landscape')) === JSON.stringify(cues));
t('old {on, style:"default"} draws the clean preset', L.resolveLook({ on: true, style: 'default' }) === L.presetById('clean').look);

// --- every preset in every format
for (const p of L.CAPTION_PRESETS) for (const f of ['landscape', 'portrait', 'square']) {
  const cs = C.buildCues(LONG, [{ start: 0, end: END }], cap(p.id), f);
  const bad = [];
  const look = p.look;
  cs.forEach((c) => { if (c.lines.length > look.lines) bad.push('lines'); c.lines.forEach((l) => { if (l.words.length > 1 && l.width > L.lineCapacity(look, f)) bad.push('width'); if (look.maxWords && l.words.length > look.maxWords) bad.push('words'); }); });
  if (bad.length) t(`${p.id} ${f}`, false, bad.join());
}
t('all presets in all formats keep line and word limits', true);
t('one word pop: one word per cue', C.buildCues(LONG, [{ start: 0, end: END }], cap('pop'), 'portrait').every((c) => c.lines.length === 1 && c.lines[0].words.length === 1));
t('portrait lowers how much fits on a line', L.lineCapacity(L.presetById('clean').look, 'portrait') < L.lineCapacity(L.presetById('clean').look, 'landscape'));

// --- cuts and reordering
const cut = [{ start: 0, end: 3.1 }, { start: 6.1, end: END }];
cues = C.buildCues(LONG, cut, cap('clean'), 'landscape');
invariants('with a cut', cues, LONG, cut, cap('clean'), 'landscape');
const shown = cues.flatMap((c) => c.lines.flatMap((l) => l.words.map((w) => w.index)));
t('words in the cut are not captioned', !shown.includes(12) && shown.includes(9) && shown.includes(21));
t('a cue ends at the cut', cues.some((c) => Math.abs(c.end - 3.1) < 0.001 || c.end < 3.1) && cues.filter((c) => c.run === 0).every((c) => c.end <= 3.1 + 1e-9));
const swapped = [{ start: 6.1, end: END }, { start: 0, end: 3.1 }];
cues = C.buildCues(LONG, swapped, cap('clean'), 'landscape');
invariants('reordered', cues, LONG, swapped, cap('clean'), 'landscape');
t('reordered clips: captions follow the play order', cues[0].lines[0].words[0].index === 20 && cues[0].start === 0 && cues[cues.length - 1].lines[0].words.some((w) => w.index < 11));
const split = [{ start: 0, end: 4 }, { start: 4, end: END }];
t('a split with nothing removed is not a cut', C.runsOf(split).length === 1);
cues = C.buildCues(LONG, [{ start: 0, end: 3.0 }, { start: 3.0, end: END }], cap('clean'), 'landscape');
t('a word half kept goes with the side holding most of it', C.buildCues(LONG, [{ start: 0, end: 3.2 }], cap('clean'), 'landscape').flatMap((c) => c.lines.flatMap((l) => l.words)).pop().index === 10);

// --- breaks: pauses, speakers, manual fixes, hidden words
const two = W([[0, 0.3, 'Hello'], [0.3, 0.6, 'there'], [2, 2.3, 'after'], [2.3, 2.6, 'pause'], [2.6, 2.9, 'next', 'B'], [2.9, 3.2, 'one', 'B']]);
cues = C.buildCues(two, [{ start: 0, end: 4 }], cap('clean'), 'landscape');
t('a long silence and a new speaker start new cues', cues.map((c) => c.text).join('|') === 'Hello there|after pause|next one', cues.map((c) => c.text).join('|'));
t('a cue holds after its words but not into the next', cues[0].end === 0.9 && cues[1].end === 2.6);
cues = C.buildCues(two, [{ start: 0, end: 4 }], cap('clean', { joins: [2] }), 'landscape');
t('a join keeps words over a silence together', cues[0].text === 'Hello there after pause');
cues = C.buildCues(LONG, [{ start: 0, end: END }], cap('clean', { splits: [LONG[3].start] }), 'landscape');
t('a split starts a new cue at its word', cues[1].lines[0].words[0].index === 3);
cues = C.buildCues(LONG, [{ start: 0, end: END }], cap('clean', { lineBreaks: [LONG[2].start] }), 'landscape');
t('a line break starts a new line', cues[0].lines[0].text === 'So today' && cues[0].lines[1].words[0].index === 2);
cues = C.buildCues(LONG, [{ start: 0, end: END }], cap('minimal', { lineBreaks: [LONG[2].start] }), 'landscape');
t('a line break in a one-line look starts a new cue', cues[0].text === 'So today');
cues = C.buildCues(LONG, [{ start: 0, end: END }], cap('clean', { hidden: [{ start: LONG[1].start, end: LONG[2].end }] }), 'landscape');
t('hidden words are left out and end the cue', cues[0].text === 'So' && cues[1].lines[0].words[0].index === 3);
t('hiding is not cutting: the times stay', cues[1].start === LONG[3].start);

// --- durations
const slow = W(Array.from({ length: 30 }, (_, i) => [i * 0.6, i * 0.6 + 0.5, 'word']));
cues = C.buildCues(slow, [{ start: 0, end: 20 }], cap('clean', { look: { ...L.presetById('clean').look, maxChars: 60 } }), 'landscape');
t('no cue longer than the maximum', cues.every((c) => c.end - c.start <= C.MAX_CUE_SEC + 1e-9));
cues = C.buildCues(W([[1, 1.1, 'Hi.'], [5, 5.2, 'Yes.']]), [{ start: 0, end: 8 }], cap('clean'), 'landscape');
t('a short cue is held to the minimum', Math.abs(cues[0].end - cues[0].start - C.MIN_CUE_SEC) < 1e-9);
cues = C.buildCues(W([[1, 1.1, 'Hi.']]), [{ start: 0.9, end: 1.3 }, { start: 5, end: 8 }], cap('clean'), 'landscape');
t('the minimum yields to a cut', cues[0].end === 0.4);

// --- text: case, scripts without spaces, emoji, width
cues = C.buildCues(W([[0, 0.2, 'hello'], [0.2, 0.4, 'world']]), [{ start: 0, end: 1 }], cap('outline'), 'landscape');
t('case applied to the shown text, files keep the transcript', cues[0].text === 'HELLO WORLD' && C.cuesToSrt(cues).includes('hello world'));
const ja = W([[0, 0.2, '今日'], [0.2, 0.4, 'は'], [0.4, 0.6, 'いい'], [0.6, 0.8, '天気'], [0.8, 1.0, 'です。']]);
cues = C.buildCues(ja, [{ start: 0, end: 2 }], cap('clean'), 'landscape');
t('Japanese joins without spaces', cues[0].text === '今日はいい天気です。', cues[0].text);
t('wide characters count two', L.widthOf('天気') === 4 && L.widthOf('ok🔥') === 4 && L.widthOf('नमस्ते') === 4);
t('Hindi keeps spaces', C.buildCues(W([[0, 0.3, 'नमस्ते'], [0.3, 0.6, 'दोस्तों']]), [{ start: 0, end: 1 }], cap('clean'), 'landscape')[0].text === 'नमस्ते दोस्तों');
const longWord = W([[0, 0.5, 'Supercalifragilisticexpialidocious-ly'], [0.5, 0.7, 'yes']]);
cues = C.buildCues(longWord, [{ start: 0, end: 1 }], cap('pop'), 'portrait');
t('a word longer than a line gets its own line', cues[0].lines[0].words.length === 1);

// --- animation states
const ws = [{ start: 0, end: 0.4 }, { start: 0.5, end: 1.0 }, { start: 1.0, end: 1.5 }];
let s = L.wordStates(ws, 0.75, 'karaoke');
t('karaoke: earlier words filled, the active one half, later empty', s[0].fill === 1 && Math.abs(s[1].fill - 0.5) < 1e-9 && s[2].fill === 0 && s[1].active);
s = L.wordStates(ws, 0.45, 'word');
t('word: the last word started stays active in a gap', s[0].active && !s[1].active);
s = L.wordStates(ws, 0.54, 'reveal');
t('reveal: unsaid words hidden, a new word fading in', s[2].alpha === 0 && Math.abs(s[1].alpha - 0.5) < 1e-9 && s[0].alpha === 1);
t('none: no active word', L.wordStates(ws, 0.7, 'none').every((x) => !x.active));
t('pop: grows from the start size to full', L.cueScale(1, 1, 'pop') === L.POP_FROM && L.cueScale(1, 1 + L.POP_SEC, 'pop') === 1 && L.cueScale(1, 1.01, 'word') === 1);
t('font size is a share of the short side in every format', L.fontPx(L.presetById('clean').look, 1920, 1080) === L.fontPx(L.presetById('clean').look, 1080, 1920) && Math.abs(L.fontCqw(L.presetById('clean').look, 'landscape') * 19.2 - L.fontPx(L.presetById('clean').look, 1920, 1080)) < 1e-9);

// --- files
cues = C.buildCues(LONG, cut, cap('clean'), 'landscape');
const srt = C.cuesToSrt(cues);
const vtt = C.cuesToVtt(cues);
t('SRT numbered blocks with comma times', /^1\n00:00:00,000 --> 00:00:0\d,\d{3}\n/.test(srt) && srt.split('\n\n').length === cues.length);
t('VTT header and dot times', vtt.startsWith('WEBVTT\n\n') && /00:00:00\.000 --> /.test(vtt));
t('cueAt finds the cue at a time', C.cueAt(cues, cues[2].start + 0.01) === cues[2] && C.cueAt(cues, -1) === null);


// --- fixes (captionFixes.ts)
let c0 = { on: true, style: 'clean' };
let c1 = F.setFix(c0, 'splits', 3.3, true);
t('a split is stored at the word and removed again', JSON.stringify(c1.splits) === '[3.3]' && !('splits' in F.setFix(c1, 'splits', 3.3, false)));
t('a join replaces a split at the same word', JSON.stringify(F.setFix(c1, 'joins', 3.3, true).joins) === '[3.3]' && !('splits' in F.setFix(c1, 'joins', 3.3, true)));
t('hidden ranges merge', JSON.stringify(F.hide(F.hide(c0, 1, 2), 1.5, 3).hidden) === '[{"start":1,"end":3}]' && !('hidden' in F.unhide(F.hide(c0, 1, 2), 0)));
t('an edited range maps to take ranges through cuts', JSON.stringify(F.sourceRanges([{ start: 10, end: 12 }, { start: 0, end: 5 }], 1, 3)) === '[{"start":11,"end":12},{"start":0,"end":1}]');
const fw = [{ text: 'Q,' }, { text: 'is' }, { text: 'q' }, { text: 'great.' }, { text: '(Q)' }];
t('fix one word', JSON.stringify(F.corrections(fw, 2, 'Cue', false)) === '[{"i":2,"from":"q","to":"Cue"}]');
t('fix all keeps each word\'s punctuation', F.corrections(fw, 2, 'Cue', true).map((x) => x.to).join(' ') === 'Cue, Cue (Cue)');
t('an empty correction is nothing', F.corrections(fw, 1, '  ', true).length === 0);
t('emoji allowed in a correction', F.corrections(fw, 3, 'great 🔥', false)[0].to === 'great 🔥');
t('look changes keep the rest of the look', F.withLook(c0, { size: 7 }).look.size === 7 && F.withLook(c0, { size: 7 }).look.font === 'Inter' && F.withLook(c0, { size: 7 }).style === 'custom');
cues = C.buildCues(LONG, [{ start: 0, end: END }], cap('clean'), 'landscape');
const joinedCues = C.buildCues(LONG, [{ start: 0, end: END }], F.joinNext(cap('clean', { splits: [LONG[3].start] }), C.buildCues(LONG, [{ start: 0, end: END }], cap('clean', { splits: [LONG[3].start] }), 'landscape')[1]), 'landscape');
t('join next undoes a split', JSON.stringify(joinedCues.map((x) => x.text)) === JSON.stringify(cues.map((x) => x.text)));

// --- a real transcript
if (process.env.CAPTIONS_CHECK_TRANSCRIPT) realReport(JSON.parse(readFileSync(process.env.CAPTIONS_CHECK_TRANSCRIPT, 'utf8')).words, Number(process.env.CAPTIONS_CHECK_CUTS ?? 0));

function randomCuts(words, n) {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const end = words[words.length - 1].end + 1;
  const marks = Array.from({ length: n * 2 }, () => +(rnd() * end).toFixed(3)).sort((a, b) => a - b);
  const clips = [];
  let at = 0;
  for (let i = 0; i < marks.length; i += 2) { if (marks[i] - at > 0.05) clips.push({ start: at, end: marks[i] }); at = marks[i + 1]; }
  if (end - at > 0.05) clips.push({ start: at, end });
  return clips;
}

function realReport(words, cuts) {
  const clips = cuts ? randomCuts(words, cuts) : [{ start: 0, end: words[words.length - 1].end + 1 }];
  const q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(p * arr.length))];
  for (const p of L.CAPTION_PRESETS) for (const f of ['landscape', 'portrait', 'square']) {
    const cs = C.buildCues(words, clips, cap(p.id), f);
    invariants(`real ${words.length} words, ${clips.length} clips, ${p.id} ${f}`, cs, words, clips, cap(p.id), f);
    if (f !== 'landscape' && p.id !== 'shorts') continue;
    const dur = cs.map((c) => c.end - c.start).sort((a, b) => a - b);
    const cps = cs.map((c) => c.text.replace('\n', ' ').length / (c.end - c.start)).sort((a, b) => a - b);
    const short = dur.filter((d) => d < C.MIN_CUE_SEC - 1e-9).length;
    console.log(`     ${p.id}/${f}: ${cs.length} cues; seconds p10 ${q(dur, 0.1).toFixed(2)} p50 ${q(dur, 0.5).toFixed(2)} max ${dur[dur.length - 1].toFixed(2)}; under min ${short} (next cue or cut came first); chars/s p50 ${q(cps, 0.5).toFixed(1)} p90 ${q(cps, 0.9).toFixed(1)} max ${cps[cps.length - 1].toFixed(1)}`);
  }
}

if (fail) { console.log(`${fail} failed`); process.exit(1); }
