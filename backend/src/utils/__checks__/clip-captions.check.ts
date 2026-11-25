// Standalone check for animated clip captions (utils/clipCaptions.ts, services/clipCaptionFile.ts rules).
//
//   run (from backend/):  npx tsx src/utils/__checks__/clip-captions.check.ts
//
// Asserts: which words a clip shows and their clip-time mapping (trims, Trim to fit, a word cut in half),
// emojis out; chunking (max 2 lines, max 5 words a line, breaks on pauses, sentence ends, commas and a
// new speaker, the character limit per shape); timing (hold after the last word, never into the next
// phrase, word turns back to back); the layout (safe zone of the 9:16 platforms, size per shape); the
// ASS file (header, colours, escaping, one event per word turn, karaoke \kf on a centisecond grid); a
// changed caption style marks the made files out of date; and the frontend twin is the same file.

import fs from 'fs';
import path from 'path';
import {
  CLIP_CAPTION_PRESETS, MAX_LINE_WORDS, activeWordAt, assColor, assEscape, assTime, buildAss, captionLayout, captionPreset,
  chunkCaptions, cleanCaptionText, clipCaptionCues, clipCaptionWords, cueAt, cueSpans, cueWords, fillAt, isCaptionChoice, popScale,
  type CaptionWordIn,
} from '../clipCaptions';
import { ASPECTS, DEFAULT_TARGETS, safeZoneFor } from '../platformFormats';
import { effectiveClip } from '../../services/clipAdjustService';
import { formatState, renderMatches } from '../../services/clipFormatService';
import { captionFilter } from '../../services/clipRenderService';
import type { IClipRender } from '../../models/Clip';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, e = 1e-6): boolean => Math.abs(a - b) <= e;
const here = (f: string): string => fs.readFileSync(path.resolve(__dirname, f), 'utf8');

check(here('../clipCaptions.ts') === here('../../../../frontend/lib/clips/clipCaptions.ts'), 'frontend/lib/clips/clipCaptions.ts is identical to the backend copy');

/** Words every 0.4 s from `at`, each 0.3 s long. */
const say = (text: string, at = 10, step = 0.4, speaker?: string): CaptionWordIn[] =>
  text.split(' ').map((t, i) => ({ start: at + i * step, end: at + i * step + 0.3, text: t, ...(speaker ? { speaker } : {}) }));

// Presets and choices.
check(CLIP_CAPTION_PRESETS.map((p) => p.id).join() === 'bold-pop,karaoke,clean,boxed', 'four presets in order');
check(captionPreset('bold-pop')?.active === '#C7F000', 'Bold pop highlights in lime');
check(captionPreset('boxed')?.box === '#000000' && captionPreset('boxed')?.text === '#FFFFFF', 'Boxed: black box, white text');
check(isCaptionChoice('off') && isCaptionChoice('karaoke') && !isCaptionChoice('neon') && !isCaptionChoice(3), 'choices: off and the presets only');

// Text: emojis out, braces plain.
check(cleanCaptionText('wow 🚀🔥') === 'wow', 'emojis removed', cleanCaptionText('wow 🚀🔥'));
check(cleanCaptionText('👍🏽') === '', 'an emoji-only word is empty');
check(cleanCaptionText('{tag}') === '(tag)', 'braces become brackets');

// Words in clip time.
{
  const words = say('one two three four five six');
  const w = clipCaptionWords(words, 10.4, 11.8);
  check(w.map((x) => x.text).join() === 'two,three,four,five', 'only words whose middle is inside', w.map((x) => x.text));
  check(near(w[0].start, 0) && near(w[0].end, 0.3), 'first word mapped to clip time', w[0]);
  check(near(w[3].start, 1.2) && near(w[3].end, 1.4), 'a word past the end is clamped to the clip length', w[3]);
  const half = clipCaptionWords([{ start: 9.9, end: 10.3, text: 'cut' }], 10, 12);
  check(half.length === 1 && half[0].start === 0, 'a word cut at the start but mostly inside starts at 0', half);
  check(clipCaptionWords([{ start: 9.5, end: 10.1, text: 'out' }], 10, 12).length === 0, 'a word mostly before the clip is left out');
  check(clipCaptionWords([{ start: 10.2, end: 10.5, text: '🚀' }], 10, 12).length === 0, 'an emoji word is dropped');
  const trimmed = effectiveClip({ startSec: 10, endSec: 30, adjustedStartSec: 10.8, adjustedEndSec: 11.6 });
  const t = clipCaptionWords(words, trimmed.startSec, trimmed.endSec);
  check(t.map((x) => x.text).join() === 'three,four', 'the trimmed (adjusted or fitted) range is the one used', t);
}

// Chunking.
const layout916 = captionLayout('9:16', ASPECTS['9:16'], safeZoneFor(DEFAULT_TARGETS, '9:16'));
{
  const long = clipCaptionWords(say('a b c d e f g h i j k l m n o p q r s t u'), 10, 30);
  const cues = chunkCaptions(long, layout916, 20);
  check(cues.every((c) => c.lines.length <= 2 && c.lines.every((l) => l.length <= MAX_LINE_WORDS)), 'max 2 lines of 5 words');
  check(cues[0].lines.length === 2 && cues[0].lines[0].length === 5, 'a run of short words fills two lines of five');
  check(cues.flatMap(cueWords).length === long.length, 'every word appears once');

  const sentences = chunkCaptions(clipCaptionWords(say('This is short. And this follows'), 10, 20), layout916, 10);
  check(sentences.length === 2 && cueWords(sentences[0]).map((w) => w.text).join(' ') === 'This is short.', 'a sentence end starts a new phrase', sentences.map((c) => cueWords(c).map((w) => w.text)));

  const pause = [...say('before the pause', 10), ...say('after it', 12)];
  check(chunkCaptions(clipCaptionWords(pause, 10, 14), layout916, 4).length === 2, 'a pause starts a new phrase');

  const comma = chunkCaptions(clipCaptionWords(say('well you know, it is fine'), 10, 14), layout916, 4);
  check(comma.length === 1 && comma[0].lines[0].map((w) => w.text).join(' ') === 'well you know,', 'a comma ends the line', comma[0].lines.map((l) => l.map((w) => w.text)));

  const people = [...say('I think so', 10, 0.4, 'a'), ...say('me too', 11.2, 0.4, 'b')];
  check(chunkCaptions(clipCaptionWords(people, 10, 13), layout916, 3).length === 2, 'another person talking starts a new phrase');

  const wide = chunkCaptions(clipCaptionWords(say('extraordinary unbelievable'), 10, 12), layout916, 2);
  check(wide[0].lines.length === 2, 'the character limit breaks a line before five words', wide[0].lines.map((l) => l.length));
  const huge = chunkCaptions(clipCaptionWords([{ start: 10, end: 11, text: 'pneumonoultramicroscopic' }], 10, 12), layout916, 2);
  check(huge[0].scale < 1 && near(huge[0].scale, 18 / 24, 1e-3), 'one word too long for the width is drawn smaller', huge[0].scale);
  const wideLayout = captionLayout('16:9', ASPECTS['16:9'], null);
  check(wideLayout.lineChars > layout916.lineChars, '16:9 fits more characters a line');
}

// Timing.
{
  const words = clipCaptionWords([...say('first phrase here.', 10), ...say('second one', 11.4)], 10, 13);
  const cues = chunkCaptions(words, layout916, 3);
  check(near(cues[0].start, 0), 'a phrase starts on its first word');
  check(cues[0].end <= cues[1].start + 1e-9, 'a phrase never runs into the next', cues.map((c) => [c.start, c.end]));
  check(near(cues[1].end, Math.min(3, 2.1 + 0.4)), 'the last phrase holds a moment, within the clip', cues[1].end);
  const spans = cueSpans(cues[0]);
  check(spans.every((s, i) => i === 0 || near(s.start, spans[i - 1].end)), 'word turns are back to back');
  check(near(spans[spans.length - 1].end, cues[0].end), 'the last turn lasts to the phrase end');
  check(activeWordAt(cues[0], 0.05) === 0 && activeWordAt(cues[0], 0.45) === 1 && activeWordAt(cues[0], 1.05) === 2, 'the spoken word follows time');
  check(cueAt(cues, 0.5) === cues[0] && cueAt(cues, 1.5) === cues[1] && cueAt(cues, 2.95) === null, 'the phrase on screen at a time');
  check(popScale(0) === 100 && near(popScale(0.08), 118) && near(popScale(0.12), 114) && popScale(1) === 110, 'pop: up to 118, settles at 110');
  check(fillAt(cues[0], 0, 0) === 0 && near(fillAt(cues[0], 0, 0.2), 0.5) && fillAt(cues[0], 0, 0.5) === 1, 'karaoke fill over the turn');
}

// Layout clear of the platform buttons.
{
  const z = safeZoneFor(DEFAULT_TARGETS, '9:16');
  check(z !== null && layout916.marginV >= Math.round(1920 * z.bottom), 'above the bottom safe zone', layout916);
  check(z !== null && layout916.marginR >= Math.round(1080 * z.right) && layout916.marginL >= Math.round(1080 * z.left), 'inside the side safe zone');
  check(layout916.width === 1080 && layout916.height === 1920 && layout916.fontSize > 60, 'sized for 1080x1920', layout916.fontSize);
  check(captionLayout('1:1', ASPECTS['1:1'], null).marginV === Math.round(1080 * 0.1), 'square: a small edge margin');
}

// ASS.
{
  check(assColor('#C7F000') === '&H0000F0C7', 'colour as &HAABBGGRR');
  check(assTime(3725.456) === '1:02:05.46', 'H:MM:SS.cc', assTime(3725.456));
  check(!/\\N/.test(assEscape('a\\Nb')) && !assEscape('{x}').includes('{'), 'escaping: no \\N or braces from text');
  const { cues, layout } = clipCaptionCues([...say('nobody talks about this', 10), { start: 11.6, end: 11.9, text: 'back\\Nslash' }], { startSec: 10, endSec: 13 }, '9:16', ASPECTS['9:16'], safeZoneFor(DEFAULT_TARGETS, '9:16'));
  const pop = buildAss(cues, captionPreset('bold-pop')!, layout);
  check(pop.includes('PlayResX: 1080') && pop.includes('PlayResY: 1920') && pop.includes('WrapStyle: 2'), 'header sized to the output');
  check(/Style: Cue,Inter,\d+,&H00FFFFFF,/.test(pop), 'white text style');
  const events = pop.split('\n').filter((l) => l.startsWith('Dialogue:'));
  check(events.length === cueWords(cues[0]).length, 'one event per word turn', events.length);
  check(events[0].includes('{\\c&H00F0C7&') && events[0].includes('\\t(0,80,\\fscx118\\fscy118)'), 'spoken word in lime with a pop', events[0]);
  check(events[0].includes('NOBODY') && !events[0].includes('nobody'), 'Bold pop is upper case');
  check(!events.some((e) => /\\NSLASH|\\Nslash/.test(e)), 'a backslash in a word never becomes a line break', events.slice(-1));
  const kara = buildAss(cues, captionPreset('karaoke')!, layout).split('\n').filter((l) => l.startsWith('Dialogue:'));
  check(kara.length === cues.length && kara[0].includes('{\\kf40}talks'), 'karaoke: one event per phrase with \\kf fills', kara[0]);
  const kfTotal = [...kara[0].matchAll(/\\kf(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0);
  check(kfTotal === Math.round(cues[0].end * 100) - Math.round(cues[0].start * 100), 'karaoke fills add up to the phrase', kfTotal);
  check(/Style: Cue,Inter,\d+,&H0000F0C7,&H00FFFFFF,/.test(buildAss(cues, captionPreset('karaoke')!, layout)), 'karaoke fills from white to lime');
  const boxed = buildAss(cues, captionPreset('boxed')!, layout);
  check(/Style: Cue,Inter,\d+,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,3,/.test(boxed), 'boxed: opaque black box (border style 3)');
  const clean = buildAss(cues, captionPreset('clean')!, layout);
  check(clean.includes('{\\b1}talks{\\b0}') && /Style: Cue,Inter,\d+,[^,]+,[^,]+,[^,]+,[^,]+,0,/.test(clean), 'clean: regular text, spoken word bold');
}

// A change of captions marks the made files out of date.
{
  const render: IClipRender = { aspect: '9:16', s3Key: 'k', url: 'u', size: 1, width: 1080, height: 1920, startSec: 0, endSec: 10, cropBias: 0.5, rendererVersion: 'clip-render-1' };
  check(renderMatches(render, effectiveClip({ startSec: 0, endSec: 10 })), 'a file without captions matches captions off');
  check(!renderMatches(render, effectiveClip({ startSec: 0, endSec: 10, captionStyle: 'karaoke' })), 'turning captions on makes it out of date');
  check(renderMatches({ ...render, captions: 'karaoke' }, effectiveClip({ startSec: 0, endSec: 10, captionStyle: 'karaoke' })), 'made with the same style: current');
  check(!renderMatches({ ...render, captions: 'karaoke' }, effectiveClip({ startSec: 0, endSec: 10, captionStyle: 'boxed' })), 'another style: out of date');
  check(effectiveClip({ startSec: 0, endSec: 10, captionStyle: 'neon' }).captions === 'off', 'an unknown stored style reads as off');
  const state = formatState({ startSec: 0, endSec: 10, status: 'ready', renders: [{ ...render, captions: 'clean' }], captionStyle: 'bold-pop' });
  check(state[0].made && !state[0].upToDate, 'the review shows Cut it again');
}

// The filter names the file only.
check(captionFilter('/tmp/cue-clips/captions_ab-12_9x16.ass') === 'ass=captions_ab-12_9x16.ass', 'filter uses the bare file name');
let refused = false;
try { captionFilter("/tmp/x/it's:bad.ass"); } catch { refused = true; }
check(refused, 'a file name with quotes or colons is refused');

process.stdout.write(`${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
