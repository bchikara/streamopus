// Standalone check for quote card text, layout and escaping (utils/quoteText, quoteCard, quoteGraph,
// quoteCardRules).
//
//   run (from backend/):  npx tsx src/utils/__checks__/quote-text.check.ts
//
// Asserts: curly quotes and apostrophes by context; a spoken line tidied (fillers, stutters, outer
// quotes, capital); smart line breaks (within the width, balanced, no lone last word, no line ending
// on "the", a break after a comma preferred); text fitted to its box (smaller for longer quotes, at the
// minimum it still returns); ASS escaping (no tag can be opened from the quote, speaker or show, no
// newline breaks an event, PlayRes per size); word-by-word light-up tags for the video and timing
// when an edited quote has a different word count; every layout and size keeps its boxes inside the
// card; the style is cleaned field by field; the look key; the video's range.

import { breakLines, curlyQuotes, fitText, plainText, tidyQuote, wrapQuote } from '../quoteText';
import { DEFAULT_QUOTE_STYLE, QUOTE_LAYOUTS, QUOTE_SIZES, QUOTE_SIZE_IDS, quoteGeometry, readableOn, sanitizeQuoteStyle, type Box } from '../quoteCard';
import { buildQuoteGraph, fitQuote, geometryFor, quoteAss, timesForWords, UNSAID_ALPHA } from '../quoteGraph';
import { cleanCardInput, quoteLook, videoRange, VIDEO_MAX_SEC } from '../quoteCardRules';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

// Quotes and tidying.
check(curlyQuotes(`She said "don't stop" and 'kept going'`) === 'She said “don’t stop” and ‘kept going’', 'curly quotes by context', curlyQuotes(`She said "don't stop" and 'kept going'`));
check(curlyQuotes("the '90s") === 'the ‘90s', 'a leading apostrophe after a space opens');
check(tidyQuote('  "um so I I think, uh, the best teams ship small."  ') === 'So I think, the best teams ship small.', 'fillers, stutter and outer quotes out, capital first', tidyQuote('  "um so I I think, uh, the best teams ship small."  '));
check(tidyQuote('x'.repeat(500)).length <= 280, 'quote capped at 280 characters');
check(wrapQuote('Hi') === '“Hi”', 'wrapped in curly marks');
check(plainText('a{\\b1}b\nc\u0007', 60) === 'a(/b1)b c', 'plain text: no braces, backslashes or control characters', plainText('a{\\b1}b\nc\u0007', 60));

// Line breaking.
const quote = 'The best advice I ever got was not to work harder, but to work on the right thing.';
const lines = breakLines(quote, 22);
check(lines.join(' ') === quote, 'breaking keeps every word in order');
check(lines.every((l) => l.length <= 22), 'every line within the width', lines);
const lens = lines.map((l) => l.length);
check(Math.max(...lens.slice(0, -1)) - Math.min(...lens.slice(0, -1)) <= 10, 'lines come out balanced', lines);
check(lines[lines.length - 1].split(' ').length > 1, 'no lone word on the last line', lines);
check(lines.slice(0, -1).every((l) => !/\b(the|a|to)$/i.test(l)), 'no line ends on "the", "a" or "to"', lines);
const comma = breakLines('Work on the right thing, not the loudest one in the room.', 32);
check(comma[0] === 'Work on the right thing,', 'a break falls after the comma', comma);
check(breakLines('Supercalifragilisticexpialidocious works', 10)[0] === 'Supercalifragilisticexpialidocious', 'a word longer than the line stands alone');
check(breakLines('', 20).length === 0, 'no words, no lines');

// Fitting.
const box = { width: 900, height: 600 };
const font = { charWidth: 0.56, lineHeight: 1.22 };
const shortFit = fitText('Ship small, ship often.', box, font, { min: 30, max: 90 });
const longFit = fitText(`${quote} ${quote} ${quote}`, box, font, { min: 30, max: 90 });
check(shortFit.size === 90, 'a short quote takes the biggest size', shortFit.size);
check(longFit.size < shortFit.size && longFit.lines.length * longFit.size * 1.22 <= 600, 'a long quote is made smaller to fit', longFit);
const tiny = fitText('word '.repeat(200), { width: 200, height: 50 }, font, { min: 20, max: 40 });
check(tiny.size === 20 && tiny.lines.length > 0, 'at the minimum size it still returns');

// Geometry: every layout, size, with and without a picture and logo, stays inside the card.
const inside = (b: Box, w: number, h: number) => b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 && b.x + b.w <= w && b.y + b.h <= h;
for (const layout of QUOTE_LAYOUTS) {
  for (const size of QUOTE_SIZE_IDS) {
    for (const picture of [false, true]) {
      const g = quoteGeometry({ layout, size }, { picture, logo: true });
      const { width, height } = QUOTE_SIZES[size];
      const where = `${layout} ${size}${picture ? ' with picture' : ''}`;
      check(g.width === width && g.height === height, `${where}: card size`);
      check(inside(g.text, width, height) && g.text.h > height * 0.2, `${where}: text box inside and roomy`, g.text);
      check(!g.picture || inside(g.picture, width, height), `${where}: picture inside`, g.picture);
      check(Boolean(g.picture) === picture, `${where}: picture only when there is one`);
      check(g.byline.y + g.byline.size * 2.2 <= height && g.byline.y > g.text.y, `${where}: byline below the text, on the card`, g.byline);
      check(!g.picture?.round || g.picture.w === g.picture.h, `${where}: a face is square before it is made round`);
      check(Boolean(g.logo) && g.logo!.y + g.logo!.h <= height, `${where}: logo placed`);
    }
  }
}
check(quoteGeometry({ layout: 'split', size: 'wide' }, { picture: true, logo: false }).picture!.w < 1200 / 2, 'split on a wide card puts the picture at the side');
check(quoteGeometry({ layout: 'split', size: 'story' }, { picture: true, logo: false }).picture!.w === 1080, 'split on a tall card puts the picture on top');

// Style cleaning.
const s = sanitizeQuoteStyle({ layout: 'poster', size: 'nope', picture: 'cover', background: '#ffffff', text: 'red', accent: '#00ff00', font: 'Comic Sans', logo: 'yes' });
check(s.layout === 'poster' && s.size === DEFAULT_QUOTE_STYLE.size && s.picture === 'cover', 'layout kept, unknown size falls back');
check(s.background === '#FFFFFF' && s.text === DEFAULT_QUOTE_STYLE.text && s.accent === '#00FF00', 'colours checked and upper-cased');
check(s.font === 'Inter' && s.logo === false, 'only brand fonts, logo only as a boolean');
check(readableOn('#FFFFFF') === '#0A0A0A' && readableOn('#121316') === '#FFFFFF', 'readable text colour by background');

// ASS: escaping and structure.
const evil = { text: 'Say {\\an5\\pos(0,0)} hi \\N and \n more', speaker: 'Ada {\\b0}', show: 'Show\\Name' };
const card = cleanCardInput(evil, { text: '', speaker: '', show: '', style: DEFAULT_QUOTE_STYLE });
check(typeof card !== 'string', 'an odd quote is cleaned, not refused');
if (typeof card !== 'string') {
  const g = geometryFor(card.style, { picture: false, logo: false });
  const ass = quoteAss({ style: card.style, words: card, geometry: g, durationSec: 1 });
  const events = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  const userText = events.map((e) => e.replace(/\{(?:\\(?:an\d|pos\(\d+,\d+\)|fs\d+|b0|c&H[0-9A-F]+&))+\}/g, '').replace(/\\N/g, ' '));
  check(!userText.some((t) => /[{}]/.test(t)), 'no brace from the quote, speaker or show reaches the ASS', userText);
  check(!userText.some((t) => /\\(?!⁠)/.test(t)), 'every backslash from the text is neutralised', userText);
  check(ass.includes('PlayResX: 1080') && ass.includes('PlayResY: 1080'), 'PlayRes is the card size');
  check(events.length === 3, 'quote, mark and byline events', events.length);
}
const noName = quoteAss({ style: DEFAULT_QUOTE_STYLE, words: { text: 'Ship small.', speaker: '', show: '' }, geometry: geometryFor(DEFAULT_QUOTE_STYLE, { picture: false, logo: false }), durationSec: 1 });
check(!noName.includes('Byline,,'), 'no byline event when speaker and show are empty');
const centred = { ...DEFAULT_QUOTE_STYLE, layout: 'centered' as const };
const fitC = fitQuote(quote, geometryFor(centred, { picture: false, logo: false }), 'Inter');
check(fitC.lines[0].startsWith('“') && fitC.lines[fitC.lines.length - 1].endsWith('”'), 'a layout without the big mark wraps the line in curly quotes');

// Video: word timing.
const times = Array.from({ length: quote.split(' ').length }, (_, i) => ({ start: 0.2 + i * 0.3, end: 0.4 + i * 0.3 }));
const vid = quoteAss({ style: DEFAULT_QUOTE_STYLE, words: { text: quote, speaker: 'Ada', show: 'Show' }, geometry: geometryFor(DEFAULT_QUOTE_STYLE, { picture: false, logo: false }), durationSec: 6, times });
const tags = vid.match(/\\t\((\d+),(\d+),\\alpha&H00&\)/g) ?? [];
check(tags.length === times.length, 'one light-up per word', tags.length);
check(vid.includes(`\\alpha&H${UNSAID_ALPHA.toString(16).toUpperCase()}&`), 'unsaid words start dim');
check(Boolean(tags[0]?.includes('(200,')), 'the first word lights up when it is said', tags[0]);
const spread = timesForWords(4, [{ start: 1, end: 1.5 }, { start: 3, end: 3.5 }], 5);
check(spread.length === 4 && spread[0].start === 1 && Math.abs(spread[3].end - 3.5) < 1e-9, 'an edited quote spreads its words over the spoken span', spread);

// Graph.
const g = geometryFor({ ...DEFAULT_QUOTE_STYLE, picture: 'speaker', logo: true }, { picture: true, logo: true });
const graph = buildQuoteGraph({ geometry: g, style: DEFAULT_QUOTE_STYLE, durationSec: 4, voices: 2, pictureInput: 2, logoInput: 3, assFile: 'quote_x.ass', still: false });
check(graph.includes('[0:a][1:a]amix=inputs=2') && graph.includes('[2:v]') && graph.includes('[3:v]scale=-2:'), 'voices mixed, picture and logo read from their inputs');
check(graph.endsWith('ass=quote_x.ass,format=yuv420p[vout]'), 'text burned last, video pixel format');
let refused = '';
try { buildQuoteGraph({ geometry: g, style: DEFAULT_QUOTE_STYLE, durationSec: 0, voices: 0, pictureInput: null, logoInput: null, assFile: 'a.ass', still: true }); } catch (e) { refused = (e as Error).message; }
check(/positive/.test(refused), 'zero length refused');

// Rules.
const a = { text: 'Ship small.', speaker: 'Ada', show: 'S', style: DEFAULT_QUOTE_STYLE };
check(quoteLook(a) !== quoteLook({ ...a, style: { ...DEFAULT_QUOTE_STYLE, size: 'wide' } }) && quoteLook(a) !== quoteLook({ ...a, text: 'Ship.' }), 'the look key changes with text and size');
check(cleanCardInput({ text: '   ' }, a) === 'Write the quote first.', 'an empty quote is refused');
check(JSON.stringify(videoRange(0.1, 5, 0)) === JSON.stringify({ startSec: 0, endSec: 5.6 }), 'video range: air around the line, never before 0', videoRange(0.1, 5, 0));
check(videoRange(10, 100, 0).endSec - videoRange(10, 100, 0).startSec <= VIDEO_MAX_SEC, 'video range capped');
check(videoRange(10, 14.8, 15).endSec === 15, 'video range ends with the take');

process.stdout.write(`quote-text: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
