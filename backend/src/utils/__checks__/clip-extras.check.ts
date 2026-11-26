// Standalone check for clip extras: hook title, end card, auto-zoom and music (utils/clipExtras.ts,
// utils/clipZoom.ts, services/clipExtrasGraph.ts, services/clipRenderService.ts buildRenderArgs).
//
//   run (from backend/):  npx tsx src/utils/__checks__/clip-extras.check.ts
//
// Asserts: the frontend twins are the same files; what may be stored (sanitizeExtras) and the key that
// marks made files out of date; when the hook and end card show; hook suggestions from the clip's own
// sentences (no AI); zoom moment detection from word timing, loudness and K marks (spacing, never in the
// cards, never past the end) and the zoom curve; the ffmpeg graph with each option on, and with every
// option off byte for byte the graph of a plain cut (same args, same digest); the ducking arguments.

import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  activeExtras, applyPreset, cardText, cardWindows, ctaLine, extrasKey, handleLine, hasExtras, hookSuggestions, presetExtras,
  sanitizeExtras, speechAt, type ClipExtras,
} from '../clipExtras';
import { ZOOM_PEAK, clipZoomWords, emphasisScores, zoomAt, zoomMoments, type ZoomWord } from '../clipZoom';
import { buildCropFilter, buildRenderArgs, followExpression, type RenderClipParams } from '../../services/clipRenderService';
import { DUCK, cardsAss, ctaLayout, duckFilter, inkFor, musicBed, musicGraph, zoomExpression, zoomFilter } from '../../services/clipExtrasGraph';
import { effectiveClip } from '../../services/clipAdjustService';
import { renderMatches } from '../../services/clipFormatService';
import { cutZoom } from '../../services/clipExtrasPrep';
import type { IClipRender } from '../../models/Clip';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, e = 1e-3): boolean => Math.abs(a - b) <= e;
const here = (f: string): string => fs.readFileSync(path.resolve(__dirname, f), 'utf8');
const digest = (args: string[]): string => crypto.createHash('sha256').update(JSON.stringify(args)).digest('hex');

check(here('../clipExtras.ts') === here('../../../../frontend/lib/clips/clipExtras.ts'), 'frontend/lib/clips/clipExtras.ts is identical to the backend copy');
check(here('../clipZoom.ts') === here('../../../../frontend/lib/clips/clipZoom.ts'), 'frontend/lib/clips/clipZoom.ts is identical to the backend copy');

/** Words every `step` s from `at`, each 0.3 s long. */
const say = (text: string, at = 0, step = 0.4): ZoomWord[] => text.split(' ').map((t, i) => ({ start: at + i * step, end: at + i * step + 0.3, text: t }));
const MUSIC = '0f8c1f5e-2b4a-4c1e-9a7d-1234567890ab.mp3';

// 1. What may be stored.
{
  const none = sanitizeExtras(undefined);
  check(none.ok && Object.keys(none.extras).length === 0, 'nothing stored is no extras');
  const all = sanitizeExtras({
    hook: { text: '  Nobody  tells you {this} 🚀 ', seconds: 9 },
    cta: { kind: 'custom', text: 'Subscribe now', handle: 'cueshow', seconds: 1, logo: true },
    zoom: true,
    music: { file: MUSIC, name: 'Bed', level: 4, duck: false },
  });
  check(all.ok, 'a full set is accepted', all);
  if (all.ok) {
    check(all.extras.hook?.text === 'Nobody tells you this' && all.extras.hook.seconds === 3, 'hook: cleaned text (no braces, no emoji), length held to 3 s', all.extras.hook);
    check(all.extras.cta?.seconds === 2 && all.extras.cta.logo && all.extras.cta.text === 'Subscribe now', 'end card: at least 2 s, custom text kept', all.extras.cta);
    check(all.extras.music?.level === 1 && all.extras.music.duck === false, 'music level held to 1, duck off kept', all.extras.music);
    check(all.extras.zoom === true, 'zoom on');
  }
  check(!sanitizeExtras({ music: { file: '../../etc/passwd' } }).ok, 'music must be a stored sound file name');
  check(!sanitizeExtras({ cta: { kind: 'subscribe' } }).ok, 'an end card kind Cue does not make is refused');
  check(!sanitizeExtras('zoom').ok, 'extras must be an object');
  const preset = sanitizeExtras({ cta: { kind: 'follow', text: 'ignored' } });
  check(preset.ok && preset.extras.cta?.text === '', 'a ready-made end card stores no custom text');
  check(cardText('a\u0007b\\N', 20) === 'a b N', 'control characters and backslashes never reach the ASS file', cardText('a\u0007b\\N', 20));
}

// 2. Key, activeness, presets, windows.
{
  check(extrasKey(undefined) === '' && extrasKey({}) === '', 'no extras: empty key (files made before extras stay current)');
  check(!hasExtras({ hook: { text: '', seconds: 2 } }) && extrasKey({ hook: { text: '', seconds: 2 } }) === '', 'a hook with no words draws nothing');
  const a: ClipExtras = { zoom: true, music: { file: MUSIC, name: 'x', level: 0.3, duck: true } };
  check(extrasKey(a) !== extrasKey({ ...a, music: { ...a.music!, level: 0.4 } }), 'a new music level changes the key');
  check(extrasKey(a) === extrasKey({ ...a, music: { ...a.music!, name: 'renamed' } }), 'renaming the sound does not');
  const p = presetExtras({ hook: { text: 'Mine', seconds: 2 }, zoom: true });
  check(p.hook?.text === '' && p.hook.seconds === 2 && p.zoom === true, 'a preset keeps the hook length, not its words');
  check(applyPreset(p, { hook: { text: 'Clip words', seconds: 3 } }).hook?.text === 'Clip words', 'applying a preset keeps the clip hook words');
  check(applyPreset(p, {}, 'Suggested').hook?.text === 'Suggested', 'or takes the first suggestion');
  const w = cardWindows(10, { hook: { text: 'Hi', seconds: 2.5 }, cta: { kind: 'follow', text: '', handle: '', seconds: 3, logo: false } });
  check(w.hook?.[0] === 0 && w.hook[1] === 2.5 && w.cta?.[0] === 7 && w.cta[1] === 10, 'hook over the first 2.5 s, end card the last 3 s', w);
  const short = cardWindows(4, { hook: { text: 'Hi', seconds: 3 }, cta: { kind: 'follow', text: '', handle: '', seconds: 3, logo: false } });
  check(short.cta?.[0] === 2 && short.hook?.[1] === 2, 'on a short clip the cards share it and never overlap', short);
  check(ctaLine({ kind: 'episode', text: '', handle: '', seconds: 2, logo: false }) === 'Full episode on YouTube', 'Full episode line');
  check(handleLine('cueshow') === '@cueshow' && handleLine('@x') === '@x' && handleLine('cue.fm/show') === 'cue.fm/show' && handleLine(' ') === '', 'handles drawn with one @, websites as typed');
}

// 3. Hook suggestions, without AI.
{
  const words = say('so um we started there. Here is why most people never finish a podcast? It took us years and then it worked.');
  const s = hookSuggestions(words);
  check(s[0] === 'Here is why most people never finish a podcast?', 'the first strong sentence leads', s);
  check(s.length <= 3 && new Set(s).size === s.length, 'at most three, no repeats', s);
  const long = hookSuggestions(say(`${'word '.repeat(30)}end.`));
  check(long.every((t) => t.length <= 80), 'a long sentence is cut to a title', long);
  check(hookSuggestions([]).length === 0, 'no words: no suggestions');
  check(speechAt(words, 0.1) && !speechAt(say('a b'), 5), 'speech at a time is read from the words');
}

// 4. Zoom moments.
{
  // 30 s of steady speech, one word every 0.5 s.
  const words = say(Array.from({ length: 60 }, (_, i) => `w${String.fromCharCode(97 + (i % 26))}x`).join(' '), 0, 0.5).map((w) => ({ ...w, text: w.text.replace(/\d/g, '') }));
  words[20] = { ...words[20], text: 'NEVER!' };
  const levels = Array.from({ length: 30 * 20 }, (_, i) => (i >= 20 * 20 && i < 20 * 20 + 6 ? 0.95 : 0.3 + 0.05 * Math.sin(i)));
  const scored = emphasisScores({ words, levels, levelsPerSec: 20 });
  check(scored[20].score >= 2.5, 'a strong exclaimed word scores high', scored[20]);
  check(scored[40].why === 'loud' && scored[40].score >= 1.5, 'a word said louder than the clip scores as loud', scored[40]);
  const m = zoomMoments({ words, levels, levelsPerSec: 20, lengthSec: 30, marks: [27], avoid: [[0, 2.5]] });
  check(m.length >= 2 && m.length <= 5, 'a few punches in 30 s, at most one per 6 s', m);
  check(m.some((x) => near(x.peakAt, 10)), 'a punch lands on the exclaimed word', m.map((x) => x.peakAt));
  check(m.some((x) => near(x.peakAt, 20)), 'a punch lands on the loud word', m.map((x) => x.peakAt));
  check(m.some((x) => x.why === 'mark' && x.peakAt >= 21 && x.peakAt <= 27), 'the host mark gets a punch just before the press', m);
  check(m.every((x, i) => i === 0 || x.inAt >= m[i - 1].endAt + 2.5), 'calm between punches', m);
  check(m.every((x) => x.inAt >= 2.5 && x.endAt <= 30), 'never inside the hook, never past the end', m);
  check(zoomMoments({ words, levels, levelsPerSec: 20, lengthSec: 30, avoid: [[0, 30]] }).length === 0, 'none inside a card');
  check(zoomMoments({ words: say('just plain talk here'), lengthSec: 10 }).length === 0, 'plain talk: no punches');
  const one = m[0];
  check(zoomAt(m, one.inAt - 0.01) === 1 && near(zoomAt(m, one.peakAt + 0.1), ZOOM_PEAK) && zoomAt(m, one.endAt + 0.01) === 1, 'whole frame, fully in at the peak, back after');
  const mid = zoomAt(m, (one.inAt + one.peakAt) / 2);
  check(mid > 1.06 && mid < 1.09, 'eased in (smoothstep half way)', mid);
  const cw = clipZoomWords([{ start: 9, end: 9.4, text: 'out' }, { start: 10.2, end: 10.5, text: 'in' }], 10, 20);
  check(cw.length === 1 && near(cw[0].start, 0.2), 'source words to clip seconds', cw);
  const cut = cutZoom({ extras: { zoom: true }, levels: null, marks: [105] }, { startSec: 100, endSec: 110 }, say('a b c d e f g h i j k l m n o p q', 100, 0.5));
  check(cut.length === 1 && cut[0].why === 'mark', 'a K mark inside the cut gives a punch in clip seconds', cut);
}

// 5. The graph: all off is the plain cut, each option on adds its part.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-extras-check-'));
const caps = path.join(work, 'captions_a.ass');
const cards = path.join(work, 'cards_a.ass');
fs.writeFileSync(caps, 'x');
fs.writeFileSync(cards, 'x');
const base: RenderClipParams = { sourcePath: '/src/take.mp4', startSec: 2, endSec: 8, cropBias: 0.3, aspect: '9:16' };
const out = '/out/clip.mp4';
{
  const legacy = [
    '-hide_banner', '-loglevel', 'error', '-y', '-ss', '2.000', '-i', '/src/take.mp4', '-t', '6.000',
    '-vf', buildCropFilter(0.3, '9:16', []),
    '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out,
  ];
  const off = buildRenderArgs(base, '9:16', out);
  check(digest(off.args) === digest(legacy) && off.cwd === undefined, 'every option off: the plain cut, same digest', off.args);
  check(digest(buildRenderArgs({ ...base, extras: {} }, '9:16', out).args) === digest(legacy), 'empty extras: the same graph');
  check(digest(buildRenderArgs({ ...base, extras: { zoom: [], voice: true } }, '9:16', out).args) === digest(legacy), 'zoom with no moments: the same graph');
  const capOnly = buildRenderArgs({ ...base, captionsPath: caps }, '9:16', out);
  check(capOnly.args[capOnly.args.indexOf('-vf') + 1] === `${buildCropFilter(0.3, '9:16', [])},ass=captions_a.ass` && capOnly.cwd === work, 'captions alone: crop then ass, as before');

  const moments = zoomMoments({ words: say('this is NEVER! going to work at all, okay then', 1, 0.5), lengthSec: 6 });
  check(moments.length === 1, 'one punch for the graph', moments);
  const z = buildRenderArgs({ ...base, extras: { zoom: moments } }, '9:16', out);
  const vf = z.args[z.args.indexOf('-vf') + 1];
  check(vf.startsWith(buildCropFilter(0.3, '9:16', [])) && /scale=w=trunc\(1080\*\(1\+0\.15\*clip\(/.test(vf) && vf.includes(':eval=frame') && vf.includes('crop=1080:1920:x=(iw-1080)*0.3000:y=(ih-1920)*0.35'), 'zoom: per-frame scale and a crop at the crop position', vf);
  const keys: Array<[number, number]> = [[0, 0.2], [3, 0.8]];
  const zf = buildRenderArgs({ ...base, followKeys: keys, extras: { zoom: moments } }, '9:16', out);
  check(zf.args[zf.args.indexOf('-vf') + 1].includes(`x=(iw-1080)*${followExpression(keys)}`), 'with Follow the speaker the zoom closes in where the crop follows, never cutting the speaker off');
  const c = buildRenderArgs({ ...base, captionsPath: caps, extras: { cardsPath: cards, zoom: moments } }, '9:16', out);
  const cvf = c.args[c.args.indexOf('-vf') + 1];
  check(cvf.indexOf('eval=frame') < cvf.indexOf('ass=captions_a.ass') && cvf.endsWith(',ass=captions_a.ass,ass=cards_a.ass') && c.cwd === work, 'order: crop, zoom, captions, cards', cvf);
  check(c.extras.join() === 'zoom,cards' && c.captioned, 'the plan says what it used');

  const logo = buildRenderArgs({ ...base, extras: { cardsPath: cards, logo: { path: '/tmp/logo.png', fromSec: 3.5 } } }, '9:16', out);
  const fc = logo.args[logo.args.indexOf('-filter_complex') + 1];
  check(!logo.args.includes('-vf') && logo.args.join(' ').includes('-loop 1 -i /tmp/logo.png -t 6.000'), 'logo: a looped picture input, -t after every input', logo.args);
  check(fc.includes('[1:v]scale=-2:') && fc.includes('fade=t=in:st=3.5:d=0.3:alpha=1') && fc.includes('overlay=x=(W-w)/2:y=') && fc.includes('enable=gte(t\\,3.5)[vout]'), 'logo: scaled, faded in at the end card, centred', fc);
  check(logo.args.join(' ').includes('-map [vout] -map 0:a?'), 'logo alone: the take sound as it is');

  const mus = buildRenderArgs({ ...base, extras: { music: { path: '/tmp/bed.mp3', level: 0.3, duck: true }, voice: true } }, '9:16', out);
  const mfc = mus.args[mus.args.indexOf('-filter_complex') + 1];
  check(mus.args.join(' ').includes('-stream_loop -1 -i /tmp/bed.mp3 -t 6.000'), 'music: looped under the whole clip', mus.args);
  check(mfc.startsWith('[0:v]') && mfc.includes('[vout]') && mfc.includes('sidechaincompress') && mfc.endsWith('[aout]') && mus.args.join(' ').includes('-map [vout] -map [aout]'), 'music: one graph, video and mixed sound mapped', mfc);
  const both = buildRenderArgs({ ...base, extras: { music: { path: '/tmp/bed.mp3', level: 0.3, duck: true }, logo: { path: '/tmp/logo.png', fromSec: 3 } } }, '9:16', out);
  const bfc = both.args[both.args.indexOf('-filter_complex') + 1];
  check(bfc.includes('[1:a]') && bfc.includes('[2:v]scale'), 'music is input 1 and the logo input 2', bfc);
}

// 6. Ducking and the bed.
{
  check(duckFilter() === `sidechaincompress=threshold=${DUCK.threshold}:ratio=${DUCK.ratio}:attack=${DUCK.attack}:release=${DUCK.release}`, 'duck: a sidechain compressor with the set values');
  check(DUCK.ratio >= 4 && DUCK.release >= 200 && DUCK.release <= 800, 'ducks clearly, back up within a breath');
  const bed = musicBed({ level: 0.25, lengthSec: 20 });
  check(bed.includes('volume=0.25') && bed.includes('afade=t=in:st=0:d=1') && bed.includes('afade=t=out:st=18.5:d=1.5'), 'bed: level, fade in, fade out ending on the last frame', bed);
  const g = musicGraph({ musicInput: 1, level: 0.3, duck: true, lengthSec: 10, voice: true });
  check(g.includes('asplit=2[voice][key]') && g.includes('[bed][key]sidechaincompress') && g.includes('[voice][ducked]amix=inputs=2:duration=first') && g.includes('normalize=0'), 'ducked: the voice keys the compressor on the bed, then both mixed at full level', g);
  const nd = musicGraph({ musicInput: 1, level: 0.3, duck: false, lengthSec: 10, voice: true });
  check(!nd.includes('sidechaincompress') && nd.includes('[voice][bed]amix'), 'duck off: mixed without the compressor', nd);
  const nv = musicGraph({ musicInput: 1, level: 0.3, duck: true, lengthSec: 10, voice: false });
  check(!nv.includes('[0:a]') && nv.endsWith('[aout]'), 'a take with no sound: the bed alone', nv);
  check(zoomExpression([]) === null && zoomFilter([], { width: 1080, height: 1920 }, '0.5') === null, 'no moments: no zoom filter');
}

// 7. Cards file.
{
  const e: ClipExtras = { hook: { text: 'Here is why', seconds: 2 }, cta: { kind: 'follow', text: '', handle: 'cueshow', seconds: 3, logo: true } };
  const ass = cardsAss(e, { width: 1080, height: 1920 }, { accent: '#C7F000' }, 12) ?? '';
  check(ass.includes('PlayResX: 1080') && ass.includes('PlayResY: 1920'), 'cards: drawn in pixels of the made file');
  check(/Dialogue: 1,0:00:00\.00,0:00:02\.00,Hook,,0,0,0,,\{\\fad\(120,200\)\\fscx78\\fscy78\\t\(0,220,\\fscx100\\fscy100\)\}Here is why/.test(ass), 'hook: first 2 s, popped and faded in', ass);
  check(ass.includes('Style: Hook,Inter,81,&H00000000') && ass.includes('&H0000F0C7,&H0000F0C7,-1'), 'hook: black words on a lime box (brand accent)');
  check(ass.includes('0:00:09.00,0:00:12.00,Card') && ass.includes('Follow for more') && ass.includes('@cueshow'), 'end card: the last 3 s, its line and the handle');
  check(ass.includes('\\p1') && ass.includes('m 0 0 l 1080 0 1080 1920 0 1920'), 'end card: the picture dimmed behind it');
  check(cardsAss({ zoom: true }, { width: 1080, height: 1920 }, { accent: '#C7F000' }, 12) === null, 'no cards: no file');
  check(inkFor('#C7F000') === '#000000' && inkFor('#121316') === '#FFFFFF', 'words in black or white, whichever reads on the box');
  const l = ctaLayout({ width: 1080, height: 1920 });
  check(l.logoTop > 0 && l.logoTop + l.logoHeight < l.lineY, 'logo above the end card line', l);
}

// 8. Made files go out of date when extras change; none on matches files made before extras.
{
  const r: IClipRender = { aspect: '9:16', s3Key: 'k', url: 'u', size: 1, width: 1080, height: 1920, startSec: 0, endSec: 10, cropBias: 0.5, rendererVersion: 'clip-render-1' };
  check(renderMatches(r, effectiveClip({ startSec: 0, endSec: 10 })), 'a file without extras matches extras off');
  check(renderMatches(r, effectiveClip({ startSec: 0, endSec: 10, extras: { hook: { text: '', seconds: 2 } } })), 'an empty hook changes nothing');
  const on = effectiveClip({ startSec: 0, endSec: 10, extras: { zoom: true } });
  check(!renderMatches(r, on) && renderMatches({ ...r, extras: on.extrasKey }, on), 'turning zoom on makes it out of date; made with it, current');
  check(effectiveClip({ startSec: 0, endSec: 10, kind: 'audiogram', extras: { zoom: true } }).extrasKey === '', 'an audiogram has no extras');
  check(activeExtras(effectiveClip({ startSec: 0, endSec: 10, extras: { music: { file: 'bad' } } }).extras).music === undefined, 'stored extras that no longer pass are ignored');
}

fs.rmSync(work, { recursive: true, force: true });
process.stdout.write(`clip-extras: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
