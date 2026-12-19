// Standalone check for the captions part of the editor's document (utils/captionSchema.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/caption-schema.check.ts
//
// Asserts: an old document with only {on, style} stays exactly that; a full
// look survives a save unchanged; bad values fall back or are clamped;
// colours accept hex, hex with alpha, brand tokens and '' only where allowed;
// fixes are sorted, unique, inside the take and limited; it never throws;
// and the edit sanitizer uses it.

import { sanitizeCaptionLook, sanitizeCaptions, MAX_CAPTION_FIXES, captionColor } from '../captionSchema';
import { sanitizeEditDoc } from '../editSchema';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const old = sanitizeCaptions({ on: true, style: 'default' }, 100);
check(JSON.stringify(old) === '{"on":true,"style":"default"}', 'an old {on, style} document stays as it was', old);
check(JSON.stringify(sanitizeCaptions(undefined, 100)) === '{"on":false,"style":"default"}', 'missing captions: off, default');

const look = {
  font: 'Montserrat', weight: 800, size: 6, case: 'upper', color: '#ffffff', highlight: '@accent', activeText: '#000000', box: '#000000b8',
  outline: '#000000', stroke: 0.14, shadow: true, radius: 0.2, align: 'center', place: 'middle', y: { portrait: 62 }, lines: 1, maxChars: 16, maxWords: 3, animation: 'box',
};
const full = sanitizeCaptions({ on: true, style: 'shorts', look, splits: [3, 1, 3], joins: [2], lineBreaks: [4.5], hidden: [{ start: 5, end: 6 }] }, 100);
check(JSON.stringify(full.look) === JSON.stringify(look), 'a full look survives unchanged', full.look);
check(JSON.stringify(full.splits) === '[1,3]' && JSON.stringify(full.joins) === '[2]' && JSON.stringify(full.lineBreaks) === '[4.5]', 'fixes sorted and unique', full);
check(JSON.stringify(full.hidden) === '[{"start":5,"end":6}]', 'hidden range kept');

const bad = sanitizeCaptionLook({ font: 'Comic Sans', weight: 1234, size: 99, case: 'title', color: 'red', box: '', outline: 'javascript:x', stroke: -1, lines: 3, maxChars: 1000, maxWords: -4, animation: 'spin', y: { portrait: 140, imax: 3 } });
check(bad.font === 'Inter' && bad.weight === 900 && bad.size === 12 && bad.case === 'as-is' && bad.color === '#ffffff', 'bad values fall back or clamp', bad);
check(bad.box === '' && bad.outline === '#000000' && bad.stroke === 0 && bad.lines === 2 && bad.maxChars === 60 && bad.maxWords === 0 && bad.animation === 'none', 'more fallbacks', bad);
check(JSON.stringify(bad.y) === '{"portrait":100}', 'y clamped, unknown formats dropped', bad.y);
check(captionColor('@TEXT:cc', '') === '@text:cc' && captionColor('#AABBCCDD', '') === '#aabbccdd' && captionColor('', '#fff') === '#fff' && captionColor('', 'x', true) === '', 'colour forms');
check(sanitizeCaptionLook({ font: '@heading' }).font === '@heading', 'brand font token kept');

const many = Array.from({ length: MAX_CAPTION_FIXES + 50 }, (_, i) => i / 10);
const capped = sanitizeCaptions({ splits: many, hidden: [{ start: 90, end: 500 }, { start: 8, end: 7 }, 'x'] }, 100);
check((capped.splits?.length ?? 0) === MAX_CAPTION_FIXES, 'fix lists limited');
check(JSON.stringify(capped.hidden) === '[{"start":90,"end":100}]', 'ranges held to the take, empty ones dropped', capped.hidden);
check(!('joins' in capped) && !('look' in capped), 'empty lists and a missing look are not stored');

let threw = false;
try { for (const v of [null, 4, 'x', [], { look: [] }, { splits: 'x' }, { hidden: {} }]) sanitizeCaptions(v, 100); } catch { threw = true; }
check(!threw, 'never throws');

const doc = sanitizeEditDoc({ clips: [{ start: 0, end: 10 }], captions: { on: true, style: 'clean', look: { size: 5 }, splits: [20] } }, 10);
check(doc.ok && doc.doc.captions.look?.size === 5 && JSON.stringify(doc.doc.captions.splits) === '[10]', 'the edit sanitizer cleans captions with the take length', doc);

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
