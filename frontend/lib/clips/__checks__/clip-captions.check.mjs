// Run: node --experimental-strip-types lib/clips/__checks__/clip-captions.check.mjs
// The review's caption preview twin (lib/clips/clipCaptions.ts): it is the backend file byte for byte,
// and, run here on its own, it gives the phrases, word turns and layout the renderer burns (same numbers
// as backend/src/utils/__checks__/clip-captions.check.ts), so the preview over the player is the file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const C = await import('../clipCaptions.ts');
const P = await import('../platformFormats.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

const front = fs.readFileSync(path.join(here, '../clipCaptions.ts'), 'utf8');
const back = fs.readFileSync(path.join(here, '../../../../backend/src/utils/clipCaptions.ts'), 'utf8');
t('the twin is the backend file', front === back);

const say = (text, at = 10, step = 0.4) => text.split(' ').map((w, i) => ({ start: at + i * step, end: at + i * step + 0.3, text: w }));
const words = [...say('Nobody talks about this part.', 10), ...say('Here is why it matters to you 🚀', 12.4)];
const zone = P.safeZoneFor(P.DEFAULT_TARGETS, '9:16');
const { cues, layout } = C.clipCaptionCues(words, { startSec: 10, endSec: 16 }, '9:16', P.ASPECTS['9:16'], zone);
t('layout for 1080x1920 above the safe zone', layout.width === 1080 && layout.marginV === Math.round(1920 * (zone.bottom + 0.06)), JSON.stringify(layout));
t('phrases: sentence, then two lines', cues.length === 2 && cues[1].lines.length === 2, JSON.stringify(cues.map((c) => c.lines.map((l) => l.map((w) => w.text)))));
t('no line over five words', cues.every((c) => c.lines.every((l) => l.length <= C.MAX_LINE_WORDS)));
t('emoji gone', !C.cueWords(cues[1]).some((w) => /\u{1F680}/u.test(w.text)));
t('second phrase starts at 2.4 s of the clip', near(cues[1].start, 2.4));
t('spoken word at 0.5 s is the second', C.activeWordAt(cues[0], 0.5) === 1);
t('nothing on screen in the gap', C.cueAt(cues, 2.35) === null);
t('pop curve: peak at 80 ms', near(C.popScale(0.08), C.POP_PEAK));
t('karaoke half way through the first turn', near(C.fillAt(cues[0], 0, 0.2), 0.5));

const ass = C.buildAss(cues, C.captionPreset('bold-pop'), layout);
t('ASS events equal word turns', ass.split('\n').filter((l) => l.startsWith('Dialogue:')).length === cues.reduce((n, c) => n + C.cueSpans(c).length, 0));
t('off is a choice, nonsense is not', C.isCaptionChoice('off') && !C.isCaptionChoice('glow'));

console.log(fail ? `\n${fail} FAILED` : '\nall ok');
process.exit(fail ? 1 : 0);
