import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed, saved, seek, storedDoc } from './support/editor';

/**
 * Entry and exit animations of added sources (lib/edit/overlayMotion.ts,
 * components/tape/edit/overlays/Animation.tsx and MotionBox.tsx, export
 * planner services/export/planOverlays.ts) on a real two-person take of the
 * test account.
 * 1. In the inspector: pick Wipe in and Slide out to the right, change the
 *    out length; scrub and play through (the canvas moves only at the real
 *    start and end); reload; export 720p and read frames before, during and
 *    after each animation.
 * 2. Every preset, preview against export: the canvas at a moment inside the
 *    animation and the exported frame at the same moment, SSIM and PSNR on
 *    the area the animation paints (a solid backdrop hides the people, so
 *    only the overlay is measured). Numbers are printed.
 * Edits are named "E2E motion" and deleted at the end with their exports and
 * the frames read from them.
 */

const NAME = 'E2E motion';
const RENDER_MS = 480_000;
const BACKDROP = '#203040';
type Raw = Record<string, unknown>;
interface Motion { kind: string; sec: number; dir?: string }

const layer = (id: string, type: string, props: Raw, box = { x: 30, y: 40, w: 40, h: 20 }) => ({ id, type, name: id, ...box, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props });
const backdrop = (end: number) => ({ id: 'bg', start: 0, end, layer: layer('bg', 'color', { color: BACKDROP }, { x: 0, y: 0, w: 100, h: 100 }) });
const title = (id: string, start: number, end: number, text = 'Cue title', more: Raw = {}) => ({ id, start, end, layer: layer(id, 'text', { text, size: 3.5, color: '#000000', background: '#C7F000', weight: 700, align: 'center' }), ...more });

/** Replaces the edit's clips and overlays through the API (the editor is not open yet). */
async function setDoc(page: Page, id: string, clipEnd: number, overlays: unknown[]): Promise<void> {
  const got = await api(page, 'GET', `/api/edits/${id}`);
  const edit = got.body!.edit!;
  const doc = { ...edit.doc, clips: [{ id: 'k0', start: 0, end: clipEnd }], overlays };
  const put = await api(page, 'PUT', `/api/edits/${id}`, { doc, rev: edit.rev });
  expect(put.status).toBe(200);
}

const exportsOf = async (page: Page, editId: string): Promise<Array<{ id: string; status: string }>> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: Array<{ id: string; status: string }> }).exports;

/** Exports the saved edit at 720p and saves the file; returns its path and how long it took. */
async function export720(page: Page, editId: string, to: string): Promise<number> {
  const t0 = Date.now();
  const made = await api(page, 'POST', `/api/edits/${editId}/exports`, { kind: 'video', resolution: '720p' });
  expect(made.status).toBeLessThan(300);
  await expect.poll(async () => (await exportsOf(page, editId))[0]?.status, { timeout: RENDER_MS, intervals: [1000] }).toBe('ready');
  const ms = Date.now() - t0;
  const [row] = await exportsOf(page, editId);
  const links = (await api(page, 'GET', `/api/exports/${row.id}/download`)).body as unknown as { files: Array<{ url: string }> };
  const file = await page.request.get(links.files[0].url);
  fs.writeFileSync(to, await file.body());
  return ms;
}

async function cleanUp(page: Page, takeId: string): Promise<void> {
  const list = await api(page, 'GET', `/api/edits?recordingId=${takeId}`);
  for (const e of list.body?.edits ?? []) {
    if (!e.name.startsWith(NAME)) continue;
    for (const x of await exportsOf(page, e.id).catch(() => [])) await api(page, 'DELETE', `/api/exports/${x.id}`);
  }
  await removeEditsNamed(page, takeId, NAME);
}

/** One frame of a file as a PNG (frame index on the export's 30 fps grid). */
function frameOf(file: string, frame: number, to: string): string {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', to]);
  return to;
}

/** Share of lime pixels (the title's background) in a box of a 1280x720 frame, given in canvas %. */
function limeShare(file: string, frame: number, box: { x: number; y: number; w: number; h: number }): number {
  const px = { x: Math.round(box.x * 12.8), y: Math.round(box.y * 7.2), w: Math.round(box.w * 12.8), h: Math.round(box.h * 7.2) };
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${frame}),crop=${px.w}:${px.h}:${px.x}:${px.y}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 << 20 });
  let lime = 0;
  for (let i = 0; i < raw.length; i += 3) if (raw[i] > 150 && raw[i + 1] > 190 && raw[i + 2] < 110) lime++;
  return lime / (raw.length / 3);
}

const moving = (page: Page) => page.evaluate(() => {
  const el = document.querySelector<HTMLElement>('[data-testid="edit-overlays"] [data-motion="moving"]');
  return el ? { clip: getComputedStyle(el).clipPath, transform: getComputedStyle(el).transform, opacity: Number(getComputedStyle(el).opacity) } : null;
});

/** Seeks the paused editor to an exact time and waits until the canvas has drawn it. */
async function showAt(page: Page, t: number): Promise<void> {
  await seek(page, t);
  await page.waitForFunction((at) => Math.abs((window as unknown as { __cuePlayer: { time: number } }).__cuePlayer.time - at) < 1e-6, t);
  await page.evaluate(() => new Promise<void>((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r())); }));
  await page.waitForTimeout(120);
}

test('motion: pick in the inspector, scrub and play, reload, export 720p, frames before, during and after', async ({ page }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1280, height: 860 });
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await cleanUp(page, takeId);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  // Its own temp folder: a test run started meanwhile clears the shared results folder.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-motion-ui-'));
  try {
    await setDoc(page, id, 8, [backdrop(8), title('t1', 2, 6)]);
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);

    // Pick: In = Wipe (from the left, 0.5 s by default); Out = Slide to the right, 0.8 s.
    await page.locator('[data-testid="edit-overlay-block"][data-overlay="t1"]').first().click();
    const panel = page.getByTestId('edit-overlay-motion');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('motion-enter-none')).toHaveAttribute('aria-pressed', 'true');
    await panel.getByTestId('motion-enter-wipe').hover();
    await page.waitForTimeout(300); // hover preview plays in the tile
    await panel.getByTestId('motion-enter-wipe').click();
    await expect(panel.getByRole('radio', { name: 'In · Wipe' })).toBeVisible();
    await panel.getByRole('radio', { name: /^Out/ }).click();
    await panel.getByTestId('motion-exit-slide').click();
    await panel.getByRole('button', { name: 'To the right' }).click();
    await panel.getByTestId('motion-length').fill('0.8');
    await panel.getByTestId('motion-length').blur();
    await saved(page);
    await page.screenshot({ path: test.info().outputPath('motion-inspector.png') });
    const stored = (await storedDoc(page, id)).overlays.find((o) => o.id === 't1') as unknown as { enter: Motion; exit: Motion };
    expect(stored.enter).toEqual({ kind: 'wipe', sec: 0.5, dir: 'left' });
    expect(stored.exit).toEqual({ kind: 'slide', sec: 0.8, dir: 'right' });
    await page.keyboard.press('Escape');

    // Scrub: half way into the wipe shows the left half; in the middle nothing moves; half way out it has moved right.
    await showAt(page, 2.25);
    expect((await moving(page))?.clip).toMatch(/inset\(0px 50% 0px 0px\)/);
    await showAt(page, 4);
    expect(await moving(page)).toBeNull();
    await showAt(page, 5.6);
    const out = await moving(page);
    expect(out?.transform).toMatch(/^matrix\(1, 0, 0, 1, [1-9]/);

    // Play through the entry: the box moves only between 2.0 and 2.5 s, and through several states.
    // Sampled until the clock is past 2.7 s, not for a fixed time: after play() the clock holds until every element
    // has landed and buffered (player/engine.ts), which on a slow machine takes a good part of a second.
    await seek(page, 1.6);
    const samples = await page.evaluate(async () => {
      const p = (window as unknown as { __cuePlayer: { time: number; play(): void; pause(): void } }).__cuePlayer;
      const list: Array<{ t: number; clip: string | null }> = [];
      p.play();
      const t0 = performance.now();
      while (p.time <= 2.7 && performance.now() - t0 < 8000) {
        const el = document.querySelector<HTMLElement>('[data-testid="edit-overlays"] [data-motion="moving"]');
        list.push({ t: p.time, clip: el ? el.style.clipPath : null });
        await new Promise((r) => requestAnimationFrame(r));
      }
      p.pause();
      return list;
    });
    const during = samples.filter((s) => s.clip);
    process.stdout.write(`\n[play] ${samples.length} samples, ${during.length} moving, ${new Set(during.map((s) => s.clip)).size} distinct wipe states, times ${during[0]?.t.toFixed(3)}..${during[during.length - 1]?.t.toFixed(3)}\n`);
    expect(samples[samples.length - 1].t).toBeGreaterThan(2.6);
    expect(new Set(during.map((s) => s.clip)).size).toBeGreaterThanOrEqual(5);
    expect(during.every((s) => s.t >= 1.95 && s.t < 2.56)).toBe(true);

    // Reload: both stay.
    await page.reload();
    await editorUp(page);
    await page.locator('[data-testid="edit-overlay-block"][data-overlay="t1"]').first().click();
    await expect(page.getByTestId('edit-overlay-motion').getByRole('radio', { name: 'In · Wipe' })).toBeVisible();
    await expect(page.getByTestId('edit-overlay-motion').getByRole('radio', { name: 'Out · Slide' })).toBeVisible();

    // Export 720p: before, during the wipe (frame 67: the edge at 46% of the frame), settled, during the slide out, after.
    const video = `${dir}/ui.mp4`;
    const ms = await export720(page, id, video);
    const box = { x: 30, y: 40, w: 40, h: 20 };
    const left = { ...box, w: 18 };
    const right = { ...box, x: 52, w: 18 };
    const at = (t: number) => Math.round(t * 30);
    const read = { before: [limeShare(video, at(1.8), left), limeShare(video, at(1.8), right)], wipe: [limeShare(video, 67, left), limeShare(video, 67, right)], settled: [limeShare(video, at(4), left), limeShare(video, at(4), right)], slide: [limeShare(video, at(5.6), { ...box, w: 6 }), limeShare(video, at(5.6), { ...box, x: 64, w: 6 })], after: [limeShare(video, at(6.2), box)] };
    process.stdout.write(`[export] ${(ms / 1000).toFixed(1)} s for 8 s; lime share ${JSON.stringify(read, (_k, v: unknown) => (typeof v === 'number' ? Number(v.toFixed(3)) : v))}\n`);
    expect(read.before[0]).toBeLessThan(0.01);
    expect(read.wipe[0]).toBeGreaterThan(0.6);
    expect(read.wipe[1]).toBeLessThan(0.05);
    expect(Math.min(...read.settled)).toBeGreaterThan(0.6);
    expect(read.slide[0]).toBeLessThan(0.05); // the box has moved right: its left edge shows the backdrop
    expect(read.slide[1]).toBeGreaterThan(0.6);
    expect(read.after[0]).toBeLessThan(0.01);
  } finally {
    await cleanUp(page, takeId);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const PRESETS: Array<{ kind: string; dir?: string }> = [{ kind: 'fade' }, { kind: 'rise' }, { kind: 'slide', dir: 'left' }, { kind: 'pop' }, { kind: 'wipe', dir: 'left' }, { kind: 'typewriter' }];
/** The area a preset paints, canvas % (the title rests at 30..70 x 40..60). */
const REACH: Record<string, { x: number; y: number; w: number; h: number }> = {
  fade: { x: 28, y: 38, w: 44, h: 24 }, rise: { x: 28, y: 38, w: 44, h: 29 }, slide: { x: 0, y: 38, w: 72, h: 24 },
  pop: { x: 26, y: 36, w: 48, h: 28 }, wipe: { x: 28, y: 38, w: 44, h: 24 }, typewriter: { x: 28, y: 38, w: 44, h: 24 },
};

/** SSIM and PSNR of the export frame (scaled to the preview's size) against the preview, on one area. */
function compare(preview: string, exported: string, size: { w: number; h: number }, area: { x: number; y: number; w: number; h: number }): { ssim: number; psnr: number } {
  const crop = `crop=${Math.floor((area.w / 100) * size.w)}:${Math.floor((area.h / 100) * size.h)}:${Math.floor((area.x / 100) * size.w)}:${Math.floor((area.y / 100) * size.h)}`;
  const run = (f: string) => spawnSync('ffmpeg', ['-hide_banner', '-i', preview, '-i', exported, '-lavfi', `[0:v]format=rgb24,${crop}[a];[1:v]scale=${size.w}:${size.h}:flags=area,format=rgb24,${crop}[b];[a][b]${f}`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const ssim = Number(/All:([\d.]+)/.exec(run('ssim'))?.[1]);
  const psnrOut = run('psnr');
  const psnr = /average:inf/.test(psnrOut) ? 99 : Number(/average:([\d.]+)/.exec(psnrOut)?.[1]);
  return { ssim, psnr };
}

/** The title as seen on a frame scaled to 1280x720: its opacity, its box (px), its lime area, its letter pixels and where the letters end (px, -1 with none). Pixels off the backdrop-to-lime colour line (the preview's white corners, the black letters) are not lime. */
interface Geo { alpha: number; box: number[] | null; area: number; ink: number; inkEnd: number }
function geometry(file: string): Geo {
  const BG = [32, 48, 64];
  const v = [199 - 32, 240 - 48, 0 - 64];
  const vv = v.reduce((n, x) => n + x * x, 0);
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'scale=1280:720:flags=area,format=rgb24', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 << 20 });
  const pts: Array<[number, number, number]> = [];
  let ink = 0;
  let inkEnd = -1;
  for (let y = 216; y < 504; y++) for (let x = 0; x < 1280; x++) {
    const i = (y * 1280 + x) * 3;
    let l = ((raw[i] - BG[0]) * v[0] + (raw[i + 1] - BG[1]) * v[1] + (raw[i + 2] - BG[2]) * v[2]) / vv;
    if (Math.hypot(raw[i] - (BG[0] + l * v[0]), raw[i + 1] - (BG[1] + l * v[1]), raw[i + 2] - (BG[2] + l * v[2])) > 45) { if (raw[i] + raw[i + 1] + raw[i + 2] < 150) { ink++; inkEnd = Math.max(inkEnd, x); } l = 0; }
    pts.push([x, y, l]);
  }
  const sorted = pts.map((q) => q[2]).sort((a, b) => a - b);
  const alpha = Math.max(0, Math.min(1, sorted[Math.floor(sorted.length * 0.98)]));
  if (alpha < 0.03) return { alpha, box: null, area: 0, ink, inkEnd };
  const box = [1e9, 1e9, -1, -1];
  let area = 0;
  for (const [x, y, l] of pts) if (l > alpha * 0.5) { area++; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
  return { alpha, box, area, ink, inkEnd };
}
const edgeGap = (a: Geo, b: Geo) => (a.box && b.box ? Math.max(...a.box.map((q, i) => Math.abs(q - (b.box as number[])[i]))) : a.box || b.box ? 999 : 0);

/** The canvas as the editor draws it, saved as a PNG; returns its size. */
async function previewShot(page: Page, t: number, to: string): Promise<{ w: number; h: number }> {
  await showAt(page, t);
  const el = page.getByTestId('edit-overlays');
  await el.screenshot({ path: to, animations: 'allow' });
  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', to], { encoding: 'utf8' }).trim().split(',').map(Number);
  return { w: probe[0], h: probe[1] };
}

test('motion: every preset, preview frames against exported frames', async ({ page }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1280, height: 860 });
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await cleanUp(page, takeId);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: `${NAME} presets` });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  // Its own temp folder: a test run started meanwhile clears the shared results folder.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-motion-presets-'));
  // Overlay k: from 1 + 2.2k s for 1.6 s (whole frames), the same preset in and out, 0.6 s each.
  const startOf = (k: number) => 1 + 2.2 * k;
  const overlays = PRESETS.map((m, k) => title(`m${k}`, startOf(k), startOf(k) + 1.6, m.kind === 'typewriter' ? 'Typed title' : 'Cue title', {
    enter: { kind: m.kind, sec: 0.6, ...(m.dir ? { dir: m.dir } : {}) }, exit: { kind: m.kind, sec: 0.6, ...(m.dir ? { dir: m.dir === 'left' ? 'right' : m.dir } : {}) },
  }));
  try {
    await setDoc(page, id, 14.5, [backdrop(14.5), ...overlays]);
    const video = `${dir}/presets.mp4`;
    const ms = await export720(page, id, video);
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    await page.evaluate(() => document.fonts.ready);
    await page.keyboard.press('Escape');
    const rows: string[] = [];
    let worst = { edge: 0, alpha: 0, area: 0, ink: 0, typed: 0 };
    let worstSsim = 1;
    for (const [k, m] of PRESETS.entries()) {
      const f0 = Math.round(startOf(k) * 30);
      const shot = async (n: number) => ({ p: `${dir}/p${k}_${n}.png`, size: await previewShot(page, (f0 + n) / 30, `${dir}/p${k}_${n}.png`), e: frameOf(video, f0 + n, `${dir}/e${k}_${n}.png`) });
      // The settled frame sets how far the two differ with no animation (the preview is drawn smaller and scaled up).
      const rest = await shot(24);
      const restP = geometry(rest.p);
      const restE = geometry(rest.e);
      for (const [label, n] of [['in 17%', 3], ['in 50%', 9], ['in 83%', 15], ['out 67%', 36], ['out 33%', 42]] as const) {
        const s1 = await shot(n);
        const gp = geometry(s1.p);
        const ge = geometry(s1.e);
        const d = { edge: edgeGap(gp, ge), alpha: Math.abs(gp.alpha - ge.alpha), area: Math.abs(gp.area / Math.max(1, ge.area) - restP.area / restE.area), ink: Math.abs((gp.ink - restP.ink) - (ge.ink - restE.ink)) / Math.max(1, restE.ink), typed: Math.abs(gp.inkEnd - ge.inkEnd) };
        worst = { edge: Math.max(worst.edge, d.edge), alpha: Math.max(worst.alpha, d.alpha), area: Math.max(worst.area, ge.area ? d.area : 0), ink: m.kind === 'typewriter' ? Math.max(worst.ink, d.ink) : worst.ink, typed: m.kind === 'typewriter' ? Math.max(worst.typed, d.typed) : worst.typed };
        const ssim = compare(s1.p, s1.e, s1.size, REACH[m.kind]).ssim;
        worstSsim = Math.min(worstSsim, ssim);
        rows.push(`${m.kind.padEnd(10)} ${label.padEnd(8)} box ${JSON.stringify(ge.box)} edge ${d.edge} px  alpha ${gp.alpha.toFixed(3)}/${ge.alpha.toFixed(3)}  area ${(d.area * 100).toFixed(2)}%  ink ${(d.ink * 100).toFixed(2)}%  typed end ${d.typed} px  SSIM ${ssim.toFixed(4)}`);
      }
      // Control: the preview half way in against the export 3 frames later must look different.
      const later = geometry(frameOf(video, f0 + 12, `${dir}/c${k}.png`));
      const half = geometry(`${dir}/p${k}_9.png`);
      rows.push(`${m.kind.padEnd(10)} control  edge ${edgeGap(half, later)} px  alpha ${half.alpha.toFixed(3)}/${later.alpha.toFixed(3)}  ink ${(Math.abs((half.ink - restP.ink) - (later.ink - restE.ink)) / Math.max(1, restE.ink) * 100).toFixed(2)}%  typed end ${Math.abs(half.inkEnd - later.inkEnd)} px (3 frames off)`);
    }
    process.stdout.write(`\n[presets] export of 14.5 s with six animated titles: ${(ms / 1000).toFixed(1)} s\n${rows.join('\n')}\n[presets] worst inside an animation: edge ${worst.edge} px, alpha ${worst.alpha.toFixed(3)}, area ${(worst.area * 100).toFixed(2)}%, typewriter letters ${(worst.ink * 100).toFixed(2)}%, typed end ${worst.typed} px, SSIM ${worstSsim.toFixed(4)}\n`);
    expect(worst.edge).toBeLessThanOrEqual(3);
    expect(worst.alpha).toBeLessThan(0.02);
    expect(worst.area).toBeLessThan(0.02);
    // Typewriter: the typed text ends at the same place (one letter is about 20 px wide here). Letter pixel counts
    // are printed only: with one or two letters typed, the preview's scaling alone moves them by several percent.
    expect(worst.typed).toBeLessThanOrEqual(6);
  } finally {
    await cleanUp(page, takeId);
    if (!process.env.E2E_KEEP_FRAMES) fs.rmSync(dir, { recursive: true, force: true });
  }
});
