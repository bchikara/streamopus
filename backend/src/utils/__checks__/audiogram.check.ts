// Standalone check for audiograms (utils/audiogram.ts and the clip rules it plugs into).
//
//   run (from backend/):  npx tsx src/utils/__checks__/audiogram.check.ts
//
// Asserts: the style is cleaned field by field (shapes, colours, stored pictures only, text length,
// braces), the look key changes with every visible field; the layout per shape (inside the picture,
// even sizes, whole bars); the title/speaker ASS (PlayRes, colours by background, escaping, none when
// empty); the filter graph (one voice vs a mix, colour vs a looped picture as input N, bars vs line,
// wave colour, ass burns in order, bad file names and zero length refused); the clip rules (an
// audiogram is made in its own shapes, a changed look marks made files out of date, no follow); the
// main speaker of a range; and that frontend/lib/clips/audiogram.ts is the same file.

import fs from 'fs';
import path from 'path';
import {
  AUDIOGRAM_ASPECTS, DEFAULT_AUDIOGRAM, audiogramLayout, audiogramLook, buildAudiogramGraph, imageFile, labelsAss,
  mainSpeaker, sanitizeAudiogram, textColorFor, type AudiogramStyle,
} from '../audiogram';
import { effectiveClip } from '../../services/clipAdjustService';
import { aspectsFor, formatState, renderMatches } from '../../services/clipFormatService';
import type { IClipRender } from '../../models/Clip';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const here = (rel: string): string => fs.readFileSync(path.resolve(__dirname, rel), 'utf8');

check(here('../audiogram.ts') === here('../../../../frontend/lib/clips/audiogram.ts'), 'frontend/lib/clips/audiogram.ts is identical to the backend copy');

// Cleaning.
const style = (over: Partial<AudiogramStyle> = {}): AudiogramStyle => ({ ...DEFAULT_AUDIOGRAM, title: 'The Long Game', speaker: 'Ada', ...over });
const clean = sanitizeAudiogram({ formats: ['16:9', '4:5', '9:16', 'x'], background: '#ffffff', waveColor: 'red', wave: 'line', title: '  {Hi}  there ', speaker: 'a'.repeat(200), image: '/api/setups/assets/abc-1.png' });
check(typeof clean !== 'string', 'a mixed style is cleaned, not refused');
if (typeof clean !== 'string') {
  check(JSON.stringify(clean.formats) === JSON.stringify(['9:16', '16:9']), 'only audiogram shapes, in order (4:5 dropped)', clean.formats);
  check(clean.background === '#FFFFFF', 'colour upper-cased', clean.background);
  check(clean.waveColor === DEFAULT_AUDIOGRAM.waveColor, 'a colour name falls back to the default (lime)');
  check(clean.wave === 'line', 'line kept');
  check(clean.title === '(Hi) there', 'braces made plain, spaces collapsed', clean.title);
  check(clean.speaker.length === 60, 'speaker capped at 60', clean.speaker.length);
  check(clean.image === '/api/setups/assets/abc-1.png', 'a stored picture is kept');
}
check(sanitizeAudiogram({ formats: [] }) === 'Choose at least one shape: 9:16, 1:1 or 16:9.', 'no shape is refused');
check(sanitizeAudiogram({ formats: '9:16' }) === 'Choose at least one shape.', 'shapes must be a list');
for (const bad of ['https://evil.test/a.png', '/api/setups/assets/../x.png', '/api/setups/assets/a.svg', '/api/setups/assets/a.gif']) {
  const s = sanitizeAudiogram({ image: bad });
  check(typeof s !== 'string' && s.image === '', `picture refused: ${bad}`);
}
check(imageFile('/api/setups/assets/a.jpg') === 'a.jpg', 'image file name');
const kept = sanitizeAudiogram({}, style({ wave: 'line', image: '/api/setups/assets/k.webp' }));
check(typeof kept !== 'string' && kept.wave === 'line' && kept.image.endsWith('k.webp') && kept.title === 'The Long Game', 'missing fields keep the base');
const cleared = sanitizeAudiogram({ image: '', title: '' }, style({ image: '/api/setups/assets/k.webp' }));
check(typeof cleared !== 'string' && cleared.image === '' && cleared.title === '', 'empty image and title clear them');

// Look key.
const base = audiogramLook(style());
for (const change of [{ background: '#000000' }, { image: '/api/setups/assets/a.png' }, { wave: 'line' as const }, { waveColor: '#FFFFFF' }, { title: 'x' }, { speaker: 'y' }]) {
  check(audiogramLook(style(change)) !== base, `look changes with ${Object.keys(change)[0]}`);
}
check(audiogramLook(style({ formats: ['1:1'] })) === base, 'shapes are not part of the look (each shape is its own file)');

// Layout.
for (const aspect of AUDIOGRAM_ASPECTS) {
  const l = audiogramLayout(aspect);
  check(l.waveX >= 0 && l.waveX + l.waveW <= l.width && l.waveY > l.titleY && l.waveY + l.waveH < l.height, `${aspect}: wave inside the picture, under the title`, l);
  check(l.waveW % 2 === 0 && l.waveH % 2 === 0 && l.waveY % 2 === 0, `${aspect}: even sizes`, l);
  check(l.waveW === l.bars * l.barStep && l.barGap < l.barStep, `${aspect}: whole bars with gaps`, l);
}
check(audiogramLayout('9:16').width === 1080 && audiogramLayout('9:16').height === 1920 && audiogramLayout('16:9').width === 1920, 'output sizes');

// Labels.
const ass = labelsAss(style({ title: 'Ep 4 \\N {x}', speaker: 'Ada' }), '9:16', 12) ?? '';
check(ass.includes('PlayResX: 1080') && ass.includes('PlayResY: 1920'), 'labels at the output size');
check(ass.includes('Dialogue: 0,0:00:00.00,0:00:13.00,Label'), 'labels cover the whole length', ass.split('\n').pop());
check(!/\{x\}/.test(ass) && !ass.includes('Ep 4 \\N'), 'title cannot open tags or break lines', ass);
check(/\\c&H00F0C7&\}Ada/.test(ass), 'speaker in the wave colour on dark', ass);
check(labelsAss(style({ title: '', speaker: '' }), '1:1', 5) === null, 'no labels file when both are empty');
check(textColorFor({ background: '#FFFFFF', image: '' }) === '#0A0A0A' && textColorFor({ background: '#121316', image: '' }) === '#FFFFFF', 'title colour by background');
check(textColorFor({ background: '#FFFFFF', image: '/api/setups/assets/a.png' }) === '#FFFFFF', 'white over a dimmed picture');

// Graph.
const g1 = buildAudiogramGraph({ aspect: '9:16', durationSec: 8, style: style(), voices: 1, hasImage: false, labelsFile: 'labels_a.ass', captionsFile: 'captions_b.ass' });
check(g1.startsWith('[0:a]anull[mix]'), 'one voice is used as is', g1.slice(0, 40));
check(g1.includes('color=c=0x121316:s=1080x1920:r=30:d=8[bg]'), 'plain background at the shape size and length');
check(g1.includes('showfreqs=') && g1.includes('colors=0xC7F000') && g1.includes('flags=neighbor') && g1.includes('vflip'), 'bars: lime spectrum, hard edges, mirrored');
check(g1.includes('drawgrid=') && g1.includes('replace=1'), 'bars: transparent gaps');
const l916 = audiogramLayout('9:16');
check(g1.includes(`overlay=x=${l916.waveX}:y=${l916.waveY}`), 'wave placed by the layout');
check(g1.indexOf('ass=labels_a.ass') > g1.indexOf('overlay=') && g1.indexOf('ass=captions_b.ass') > g1.indexOf('ass=labels_a.ass'), 'labels then captions, over the wave');
check(g1.endsWith('format=yuv420p[vout]') && g1.includes('[aout]'), 'outputs [vout] and [aout]');
const g2 = buildAudiogramGraph({ aspect: '16:9', durationSec: 5, style: style({ wave: 'line', waveColor: '#FF3B1F' }), voices: 3, hasImage: true });
check(g2.startsWith('[0:a][1:a][2:a]amix=inputs=3'), 'three voices mixed', g2.slice(0, 60));
check(g2.includes('[3:v]scale=1920:1080') && g2.includes('drawbox=') && !g2.includes('color=c='), 'picture is input 3, cover-filled and dimmed');
check(g2.includes('showwaves=') && g2.includes('colors=0xFF3B1F') && !g2.includes('showfreqs'), 'line: showwaves in the chosen colour');
check(!g2.includes('ass='), 'no burns without files');
check(g1.includes('aformat=channel_layouts=mono,showfreqs=') && g2.includes('aformat=channel_layouts=mono,showwaves='), 'wave reads one channel (stereo drew a second colour, bars came out white)');
let threw = '';
try { buildAudiogramGraph({ aspect: '1:1', durationSec: 5, style: style(), voices: 1, hasImage: false, captionsFile: 'x;rm.ass' }); } catch (e) { threw = (e as Error).message; }
check(/not allowed/.test(threw), 'a file name that could escape the filtergraph is refused');
threw = '';
try { buildAudiogramGraph({ aspect: '1:1', durationSec: 0, style: style(), voices: 1, hasImage: false }); } catch (e) { threw = (e as Error).message; }
check(/positive/.test(threw), 'zero length refused');

// Clip rules.
const row = { startSec: 10, endSec: 30, kind: 'audiogram', audiogram: style({ formats: ['9:16', '16:9'] }), status: 'ready' as string, renders: [] as IClipRender[] };
check(JSON.stringify(aspectsFor(row)) === JSON.stringify(['9:16', '16:9']), 'an audiogram is made in its own shapes, not its platforms');
check(JSON.stringify(aspectsFor({ targets: undefined })) === JSON.stringify(['9:16']), 'a video clip keeps its platform shapes');
const cut = effectiveClip(row);
check(cut.look === audiogramLook(row.audiogram), 'effective clip carries the look');
const made = (aspect: string, look: string): IClipRender => ({ aspect, s3Key: aspect, url: '', size: 1, width: 1, height: 1, startSec: 10, endSec: 30, cropBias: 0.5, rendererVersion: 'audiogram-1', captions: 'off', look });
check(renderMatches(made('9:16', cut.look), cut), 'same look is current');
check(!renderMatches(made('9:16', 'old'), cut), 'another look is out of date');
row.renders = [made('9:16', cut.look), made('16:9', cut.look)];
check(formatState(row).every((f) => f.made && f.upToDate), 'both shapes made and current');
const restyled = { ...row, audiogram: style({ formats: ['9:16', '16:9'], background: '#FFFFFF' }) };
check(formatState(restyled).every((f) => f.made && !f.upToDate), 'a new background marks every shape out of date');
check(effectiveClip({ startSec: 1, endSec: 5 }).look === '', 'a video clip has no look');

// Main speaker.
const words = [
  { start: 0, end: 4, text: 'a', speaker: 'Ada' }, { start: 4, end: 5, text: 'b', speaker: 'Grace' },
  { start: 5, end: 12, text: 'c', speaker: 'Grace' }, { start: 20, end: 30, text: 'd', speaker: 'SPEAKER_01' },
];
check(mainSpeaker(words, 0, 10) === 'Grace', 'who talks longest inside the range', mainSpeaker(words, 0, 10));
check(mainSpeaker(words, 0, 4) === 'Ada', 'range bounds respected');
check(mainSpeaker(words, 19, 31) === '', 'an unnamed diarization label is not printed');

process.stdout.write(`audiogram: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
