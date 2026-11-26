// Standalone check for thumbnail title fitting, contrast and design rules (utils/thumbText.ts, utils/thumbDesign.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/thumb-text.check.ts
//
// Asserts: a short title is one big line; a longer one becomes two balanced lines, never three; a wider box
// or a condensed font gives a bigger size; nothing estimated is wider than its box; a title too long for two
// lines at the smallest size is cut with an ellipsis; caps and junk whitespace are cleaned; WCAG contrast
// numbers match known pairs and an outline rescues white text on white; designs are sanitised; every
// layout keeps its text box inside the picture; the ASS file is sized 1:1 and holds the lines.

import { checkContrast, cleanTitle, contrastRatio, fitTitle, luminance, MAX_LINES, MIN_FONT_PX, textWidth } from '../thumbText';
import { THUMB_ASPECTS, THUMB_LAYOUTS, assColor, fitFor, geometry, sanitizeDesign, tagTextColor, thumbGraph, titleAss, DEFAULT_DESIGN } from '../thumbDesign';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

function fitting(): void {
  const box = { w: 1100, h: 260 };
  const short = fitTitle('Big News', box, 'Inter', 200);
  check(short.lines.length === 1 && short.fontPx >= 150, 'short title: one big line', short);
  const long = fitTitle('Why every creator should record their podcast in a studio', box, 'Inter', 200);
  check(long.lines.length === 2, 'long title: two lines', long);
  check(long.lines.length <= MAX_LINES, 'never more than two lines');
  const [a, b] = long.lines.map((l) => textWidth(l, 100));
  check(Math.max(a, b) / Math.min(a, b) < 1.6, 'two lines are balanced', long.lines);
  for (const f of [short, long]) for (const l of f.lines) check(textWidth(l, f.fontPx) <= box.w + 0.5, `line fits the box width: ${l}`);
  check(long.lines.length * 1.21 * long.fontPx <= box.h + 0.5, 'lines fit the box height');
  const wider = fitTitle('Why every creator should record their podcast in a studio', { w: 1600, h: 260 }, 'Inter', 200);
  check(wider.fontPx >= long.fontPx, 'a wider box never gives a smaller size', { wider: wider.fontPx, long: long.fontPx });
  const condensed = fitTitle('Why every creator should record their podcast in a studio', box, 'Bebas Neue', 200);
  check(condensed.fontPx > long.fontPx, 'a condensed font fits bigger', { condensed: condensed.fontPx, inter: long.fontPx });
  const huge = fitTitle('word '.repeat(60).trim(), { w: 400, h: 90 }, 'Inter', 200);
  check(huge.truncated && huge.lines.join(' ').endsWith('...'), 'too long: cut with an ellipsis', huge);
  check(huge.fontPx >= MIN_FONT_PX && huge.lines.length <= 2, 'cut title stays at the smallest size or above', huge);
  check(fitTitle('', box).lines.length === 0, 'empty title: nothing drawn');
  check(cleanTitle('  hello \n  world\t ', true) === 'HELLO WORLD', 'title cleaned and capitalised');
  check(cleanTitle('x'.repeat(200)).length === 90, 'title capped at 90 characters');
}

function contrast(): void {
  check(Math.abs(contrastRatio(luminance('#FFFFFF'), luminance('#000000')) - 21) < 0.01, 'white on black is 21:1');
  check(Math.abs(contrastRatio(luminance('#777777'), luminance('#FFFFFF')) - 4.48) < 0.05, '#777 on white is about 4.48:1');
  const whiteOnWhite = checkContrast({ textHex: '#FFFFFF', outlineHex: null, backgroundLum: luminance('#F5F5F5') });
  check(!whiteOnWhite.ok, 'white text on a white sky is flagged', whiteOnWhite);
  const outlined = checkContrast({ textHex: '#FFFFFF', outlineHex: '#000000', backgroundLum: luminance('#F5F5F5') });
  check(outlined.ok, 'an outline rescues white text on white', outlined);
  check(checkContrast({ textHex: '#FFFFFF', outlineHex: null, backgroundLum: luminance('#101010') }).ok, 'white on dark passes');
  check(tagTextColor('#C7F000') === '#000000' && tagTextColor('#1A237E') === '#FFFFFF', 'tag text picks black on lime, white on navy');
  check(assColor('#C7F000') === '&H0000F0C7', 'ASS colour is &HAABBGGRR', assColor('#C7F000'));
}

function design(): void {
  const d = sanitizeDesign({ aspect: '4:3', layout: 'zigzag', focusX: 4, textColor: 'red', font: 'Comic Sans', t: -2, title: 'Hi\nthere', accent: '#abc' });
  check(d.aspect === '16:9' && d.layout === 'bottom', 'unknown shape and layout fall back', d);
  check(d.focusX === 1 && d.textColor === DEFAULT_DESIGN.textColor && d.font === 'Inter', 'out of range values fixed', d);
  check(d.t === null && d.title === 'Hi there' && d.accent === '#AABBCC', 'time, title and short colour cleaned', d);
  check(sanitizeDesign({ t: 12.34567 }).t === 12.346, 'time rounded to ms');
  for (const aspect of THUMB_ASPECTS) {
    for (const layout of THUMB_LAYOUTS) {
      const g = geometry(layout, aspect);
      const inside = g.text.x >= 0 && g.text.y >= 0 && g.text.x + g.text.w <= g.w && g.text.y + g.text.h <= g.h;
      check(inside, `${layout} ${aspect}: text box inside the picture`, g.text);
      const dd = { ...DEFAULT_DESIGN, aspect, layout, title: 'The one habit that changed my mornings' };
      const fit = fitFor(dd);
      check(fit.lines.length >= 1 && fit.lines.length <= 2 && fit.fontPx >= MIN_FONT_PX, `${layout} ${aspect}: title fits`, fit);
      const ass = titleAss(dd, fit) ?? '';
      check(ass.includes(`PlayResX: ${g.w}`) && ass.includes(`PlayResY: ${g.h}`) && ass.includes(fit.lines[0]), `${layout} ${aspect}: ASS sized 1:1 with the text`);
      const graph = thumbGraph(dd, { hasPicture: true, hasLogo: true, assFile: 'title.ass', probeW: 160 });
      check(graph.includes('[out]') && graph.includes('[probe]') && graph.includes('ass=title.ass') && graph.includes('[1:v]'), `${layout} ${aspect}: graph has outputs, title and logo`);
    }
  }
  const noPic = thumbGraph(DEFAULT_DESIGN, { hasPicture: false, hasLogo: true, assFile: null, probeW: 160 });
  check(!noPic.includes('[pic]') && noPic.includes('[0:v]scale=-2'), 'no picture: the logo is input 0');
  check(titleAss({ ...DEFAULT_DESIGN, title: 'a {\\b1} b' })?.includes('{\\b1}') === false, 'override tags in the title are removed');
}

fitting();
contrast();
design();
process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
