// Run (from frontend/): node lib/a11y/__checks__/contrast.check.mjs
// WCAG 2.2 contrast of the tape-theme colours the non-studio screens rely on.
// Text needs 4.5:1 (1.4.3); focus rings, outlines and icons need 3:1 (1.4.11).
// Lime #C7F000 is a fill colour only: on white it is about 1.3:1, so it never
// carries text or a focus ring on a light surface (see docs/ACCESSIBILITY.md).
import fs from 'node:fs';

const WHITE = '#FFFFFF';
const PANEL = '#F6F7F8';
const LIME = '#C7F000';
const INK = '#000000';
const DARK = '#0A0A0A';

function lum(hex) {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** [foreground, background, minimum, what relies on it] */
const PAIRS = [
  [INK, WHITE, 4.5, 'body text on white'],
  [INK, PANEL, 4.5, 'body text on grey panels'],
  [INK, LIME, 4.5, 'black text on the lime main button'],
  ['#4A4E55', WHITE, 4.5, 'secondary text on white'],
  ['#4A4E55', PANEL, 4.5, 'secondary text on grey panels'],
  ['#6B6F76', WHITE, 4.5, 'muted, hint and placeholder text on white (replaces #9AA0A8)'],
  ['#6B6F76', PANEL, 4.5, 'muted text on grey panels'],
  ['#C42A14', WHITE, 4.5, 'error text on white'],
  ['#C42A14', PANEL, 4.5, 'error text on grey panels'],
  [WHITE, INK, 4.5, 'white text on the black selected pill'],
  [INK, '#FF3B1F', 4.5, 'black label on the red record/danger fill (any size)'],
  [WHITE, '#FF3B1F', 3, 'white on the red fill: icons and large text only (24px, or 19px bold); 3.56:1 fails body text'],
  [LIME, DARK, 4.5, 'lime text and focus ring on dark video/scene surfaces'],
  [INK, WHITE, 3, 'focus ring (2px black outline) on white'],
  [INK, PANEL, 3, 'focus ring on grey panels'],
  [INK, LIME, 3, 'focus ring next to a lime button'],
  [LIME, DARK, 3, 'focus ring on dark surfaces (FOCUS_DARK)'],
  [INK, WHITE, 3, 'control outline (1.5px black) on white'],
];

/** Colours that must never be used as text on a light surface. */
const BANNED_TEXT = [
  [LIME, 'lime on white is 1.3:1'],
  ['#9AA0A8', 'grey #9AA0A8 on white is 2.6:1'],
  ['#B5BAC1', 'grey #B5BAC1 on white is 1.9:1'],
];

let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

for (const [fg, bg, min, what] of PAIRS) {
  const r = ratio(fg, bg);
  t(`${what} (${fg} on ${bg})`, r >= min, `${r.toFixed(2)}:1 needs ${min}:1`);
}
for (const [c, why] of BANNED_TEXT) t(`${c} is below 4.5:1 on white (${why})`, ratio(c, WHITE) < 4.5, `${ratio(c, WHITE).toFixed(2)}:1`);

// The shared styles must keep a visible ring: black outline in FOCUS, lime outline in FOCUS_DARK.
const ui = fs.readFileSync('components/tape/ui.ts', 'utf8');
t('FOCUS uses a black 2px outline', /export const FOCUS = '[^']*outline-2[^']*outline-black/.test(ui));
t('FOCUS_DARK uses a lime 2px outline', /export const FOCUS_DARK = '[^']*outline-2[^']*outline-\[#C7F000\]/.test(ui));
t('INPUT focus keeps a black outline (lime glow alone is 1.3:1)', /export const INPUT =[^\n]*focus-visible:outline-black/.test(ui));
t('no light-surface hint colour #9AA0A8 left in ui.ts', !ui.includes('#9AA0A8'));
t('BTN_DANGER labels are black on red (white is 3.56:1)', /export const BTN_DANGER = `[^`]*text-black/.test(ui) && /export const BTN_DANGER_SM = `[^`]*text-black/.test(ui));

// No low-contrast grey used as text on the non-studio screens (disabled text is exempt, WCAG 1.4.3).
const SCAN = ['components/tape', 'components/landing', 'components/cue', 'components/support', 'app'];
const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []).flatMap((e) => {
  const p = `${d}/${e.name}`;
  if (e.isDirectory()) return p.startsWith('app/studio') ? [] : walk(p);
  return /\.tsx?$/.test(p) ? [p] : [];
});
const greyText = /(?<![-:\w])(?:placeholder:)?text-\[#(9AA0A8|B5BAC1|7A7F87)\]/;
const hits = SCAN.flatMap(walk).filter((f) => greyText.test(fs.readFileSync(f, 'utf8')));
t('no #9AA0A8 / #B5BAC1 / #7A7F87 text outside disabled states', hits.length === 0, hits.join(', '));

// The public landing and its illustrations: small labels on the red fill are black (5.9:1), never white
// (3.6:1, below 4.5:1 for text under 18.66px bold). Flagged by the accessibility pass on LIVE / REC badges.
t('black text on the red fill (small labels)', ratio(INK, '#FF3B1F') >= 4.5, `${ratio(INK, '#FF3B1F').toFixed(2)}:1`);
const LANDING = walk('components/tape').filter((f) => f.endsWith('.tsx') && (!f.includes('/', 'components/tape/'.length) || /\/growth\//.test(f)));
const redWhite = /bg-\[#FF3B1F\][^"'`]*\btext-white\b/;
const svgRedWhite = /fill=\{RED\}[^\n]*\n[^\n]*<text[^\n]*fill="#fff"/;
const redHits = LANDING.filter((f) => { const s = fs.readFileSync(f, 'utf8'); return redWhite.test(s) || svgRedWhite.test(s); });
t('no white text on the red fill in landing components and illustrations', redHits.length === 0, redHits.join(', '));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
