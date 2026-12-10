// Standalone check: burned-in captions in right-to-left scripts, with real ffmpeg (libass + FriBidi + HarfBuzz).
//
//   run (from backend/):  npx tsx src/utils/__checks__/rtl-caption-burn.check.ts
//   needs: ffmpeg built with libass
//
// The clip caption renderer (utils/clipCaptions.ts buildAss, burned with the `ass` filter as
// services/clipRenderService.ts does) is given an Arabic, a Hebrew and an English phrase ending in a full stop.
// Each frame is drawn by ffmpeg and read back as grey pixels. For Arabic and Hebrew the full stop (a small,
// short blob of ink) must be at the LEFT end of the line and the letters at the right; for English the other
// way round. With the style's Encoding left at 1 (left-to-right base) the stop lands on the right, which this
// check also proves, so it would catch the fix being undone. It also asserts libass found a font for every
// letter (no "failed to find any fallback") and that the spoken-word styles (Clean's bold word, Bold pop's
// scaled word, Karaoke's fill) keep the layout.

import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildAss, captionPreset, clipCaptionCues, type CaptionWordIn } from '../clipCaptions';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const W = 1280;
const H = 720;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-rtl-burn-'));

/** Grey frame at `t` seconds with the ASS burned in, and ffmpeg's log. */
function render(ass: string, name: string, t: number): { px: Buffer; log: string } {
  const file = path.join(dir, `${name}.ass`);
  fs.writeFileSync(file, ass);
  const out = path.join(dir, `${name}.gray`);
  const r = spawnSync('ffmpeg', ['-v', 'info', '-hide_banner', '-y', '-f', 'lavfi', '-i', `color=black:s=${W}x${H}:d=3`, '-ss', String(t),
    '-vf', `ass=${file}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', out], { cwd: dir, encoding: 'utf8' });
  return { px: fs.existsSync(out) ? fs.readFileSync(out) : Buffer.alloc(0), log: `${r.stdout}${r.stderr}` };
}

interface Run { w: number; h: number }
/** The run of inked columns at each end of the caption: its width, and the height of its ink. */
function ends(px: Buffer): { left: Run; right: Run; ink: number } | null {
  if (px.length !== W * H) return null;
  const col: Array<[number, number] | null> = [];
  let ink = 0;
  for (let x = 0; x < W; x++) {
    let top = H; let bot = -1;
    for (let y = 0; y < H; y++) if (px[y * W + x] > 100) { top = Math.min(top, y); bot = Math.max(bot, y); ink++; }
    col.push(bot < 0 ? null : [top, bot]);
  }
  const xs = col.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
  if (!xs.length) return null;
  const run = (start: number, step: number): Run => {
    let x = start; let top = H; let bot = -1; let w = 0;
    while (x >= 0 && x < W && col[x]) { const c = col[x] as [number, number]; top = Math.min(top, c[0]); bot = Math.max(bot, c[1]); w++; x += step; }
    return { w, h: bot - top + 1 };
  };
  return { left: run(xs[0], 1), right: run(xs[xs.length - 1], -1), ink };
}

const words = (list: string[]): CaptionWordIn[] => list.map((text, i) => ({ start: i * 0.5, end: i * 0.5 + 0.45, text }));
const PHRASES: Array<{ lang: string; rtl: boolean; words: string[] }> = [
  { lang: 'ar', rtl: true, words: ['مرحبا', 'بالعالم.'] },
  { lang: 'he', rtl: true, words: ['שלום', 'לכולם.'] },
  { lang: 'en', rtl: false, words: ['Hello', 'everyone.'] },
];

function stopSide(e: { left: Run; right: Run }, fontPx: number): 'left' | 'right' | 'unclear' {
  const small = (r: Run) => r.w <= fontPx * 0.4 && r.h <= fontPx * 0.4;
  if (small(e.left) && !small(e.right)) return 'left';
  if (small(e.right) && !small(e.left)) return 'right';
  return 'unclear';
}

function main(): void {
  const version = execFileSync('ffmpeg', ['-hide_banner', '-buildconf'], { encoding: 'utf8' });
  check(version.includes('--enable-libass'), 'ffmpeg has libass');
  for (const style of ['clean', 'bold-pop', 'karaoke'] as const) {
    const preset = captionPreset(style);
    if (!preset) { check(false, `preset ${style}`); continue; }
    for (const p of PHRASES) {
      const { cues, layout } = clipCaptionCues(words(p.words), { startSec: 0, endSec: 2 }, '16:9', { width: W, height: H }, null);
      const ass = buildAss(cues, preset, layout);
      check(/,-1\n/.test(ass.split('\n').find((l) => l.startsWith('Style: Cue')) + '\n'), `${style}/${p.lang}: style asks libass to find the direction`);
      // After the last word's turn began, so every style shows the whole phrase.
      const { px, log } = render(ass, `${style}-${p.lang}`, 0.75);
      check(!/failed to find any fallback/i.test(log), `${style}/${p.lang}: a font was found for every letter`, log.split('\n').filter((l) => /fallback|glyph/i.test(l)).slice(0, 3));
      const e = ends(px);
      check(!!e && e.ink > 500, `${style}/${p.lang}: the caption is drawn`, e?.ink);
      if (!e) continue;
      const side = stopSide(e, layout.fontSize);
      check(side === (p.rtl ? 'left' : 'right'), `${style}/${p.lang}: the full stop is at the ${p.rtl ? 'left' : 'right'} end`, { side, e, font: layout.fontSize });
    }
  }
  // The same Arabic phrase with a left-to-right base (the old Encoding 1) puts the stop on the wrong end.
  const preset = captionPreset('clean');
  if (preset) {
    const { cues, layout } = clipCaptionCues(words(PHRASES[0].words), { startSec: 0, endSec: 2 }, '16:9', { width: W, height: H }, null);
    const ltr = buildAss(cues, preset, layout).replace(/,-1\n\n\[Events\]/, ',1\n\n[Events]');
    check(ltr.includes(',1\n\n[Events]'), 'control: Encoding 1 written');
    const e = ends(render(ltr, 'control-ltr', 0.75).px);
    check(!!e && stopSide(e, layout.fontSize) === 'right', 'control: with a left-to-right base the Arabic stop lands on the right (the bug)', e);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main();
