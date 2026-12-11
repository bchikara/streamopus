import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { endCardSec, signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed, saved, seek, storedDoc } from './support/editor';

/**
 * Transitions between clips (lib/edit/transitions.ts, player/transition.ts, preview/TransitionLayer.tsx,
 * timeline/Joins.tsx, transitions/TransitionsPanel.tsx; export services/export/planTransitions.ts) on a real
 * two-person take of the test account. The edit keeps four parts of the take, so it has three cuts.
 * In the editor: add a transition from the + on the first cut, Apply to all, change the second to Push and the
 * third to Dip to black, undo and redo, play across the first cut (the clock keeps running, the transition layer
 * shows during the window and not after), reload (all kept). Then export 720p: probe the file (length, frames),
 * compare the preview with the exported frame inside each transition (SSIM, with a 4-frames-off control), check a
 * mid-dissolve frame holds both sides, and measure the sound around every cut for clicks.
 * The edit is named "E2E transitions" and deleted at the end with its export and the frames read from it.
 */

const NAME = 'E2E transitions';
const RENDER_MS = 480_000;
const CLIPS = [{ id: 'k0', start: 0, end: 4 }, { id: 'k1', start: 6, end: 9 }, { id: 'k2', start: 11, end: 14 }, { id: 'k3', start: 15, end: 17 }];
/** The cuts in edited frames (30 fps) and what each gets. */
const CUTS = [{ frame: 120, kind: 'dissolve' }, { frame: 210, kind: 'push' }, { frame: 300, kind: 'black' }];
const HALF = 8;
const TOTAL = 360;

type Win = Window & { __cuePlayer: { time: number; length: number; getState(): { waiting: boolean; playing: boolean }; transitionView(): { placed: { kind: string }; a: { els: Map<string, HTMLMediaElement> }; b: { els: Map<string, HTMLMediaElement> } } | null } };

const exportsOf = async (page: Page, editId: string): Promise<Array<{ id: string; status: string }>> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: Array<{ id: string; status: string }> }).exports;

async function export720(page: Page, editId: string, to: string): Promise<number> {
  const t0 = Date.now();
  const made = await api(page, 'POST', `/api/edits/${editId}/exports`, { kind: 'video', resolution: '720p' });
  expect(made.status).toBeLessThan(300);
  await expect.poll(async () => (await exportsOf(page, editId))[0]?.status, { timeout: RENDER_MS, intervals: [1000] }).toBe('ready');
  const ms = Date.now() - t0;
  const [row] = await exportsOf(page, editId);
  const links = (await api(page, 'GET', `/api/exports/${row.id}/download`)).body as unknown as { files: Array<{ url: string }> };
  fs.writeFileSync(to, await (await page.request.get(links.files[0].url)).body());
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

function frameOf(file: string, frame: number, to: string): string {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', to]);
  return to;
}

/** SSIM of two pictures, the second scaled to the first's size. */
function ssim(a: string, b: string): number {
  const size = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', a], { encoding: 'utf8' }).trim().split(',').map(Number);
  const out = spawnSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', `[0:v]format=rgb24[x];[1:v]scale=${size[0]}:${size[1]}:flags=area,format=rgb24[y];[x][y]ssim`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return Number(/All:([\d.]+)/.exec(out)?.[1]);
}

/** A picture as 320x180 grey levels, and the mean difference of two. */
const gray = (file: string): number[] => [...execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'scale=320:180', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 8 << 20 })];
const mae = (x: number[], y: number[]) => x.reduce((sum, v, i) => sum + Math.abs(v - y[i]), 0) / x.length;

/**
 * Seeks the paused editor and waits until both sides of the transition have landed. The player sends its seeks on its
 * next frames (player/engine.ts follow, transition.ts drive), not inside seek(): the wait starts after two frames, or it
 * can pass at once on elements that still show the previous moment and have not started seeking yet.
 */
async function showAt(page: Page, t: number): Promise<void> {
  await seek(page, t);
  await page.evaluate(() => new Promise<void>((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r())); }));
  await page.waitForFunction((at) => {
    const p = (window as unknown as Win).__cuePlayer;
    if (Math.abs(p.time - at) > 1e-6) return false;
    const v = p.transitionView();
    return !v || [...v.a.els.values(), ...v.b.els.values()].every((el) => el.readyState >= 2 && !el.seeking);
  }, t, { timeout: 20_000 });
  await page.evaluate(() => new Promise<void>((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r())); }));
  await page.waitForTimeout(250);
}

/** Every frame for `ms`: the clock, whether it waits, and which transition the preview draws. */
const watch = (page: Page, ms: number) => page.evaluate(async (span) => {
  const p = (window as unknown as Win).__cuePlayer;
  const layer = document.querySelector<HTMLElement>('[data-testid="edit-transition-layer"]');
  const out: Array<{ t: number; waiting: boolean; drawn: string }> = [];
  const t0 = performance.now();
  while (performance.now() - t0 < span) { out.push({ t: p.time, waiting: p.getState().waiting, drawn: layer?.style.visibility === 'visible' ? layer.dataset.transition ?? '' : '' }); await new Promise((r) => requestAnimationFrame(r)); }
  return out;
}, ms);

/** The biggest sample-to-sample step of the export's sound in [from, to) seconds (mono 48 kHz). */
function samples(file: string): Int16Array {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], { maxBuffer: 64 << 20 });
  return new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 2));
}
const stepIn = (s: Int16Array, from: number, to: number) => { let m = 0; for (let i = Math.max(1, Math.floor(from * 48000)); i < Math.min(s.length, to * 48000); i++) m = Math.max(m, Math.abs(s[i] - s[i - 1])); return m; };

test('transitions: add on a cut, apply to all, change, undo, play across, reload, export 720p, preview against export, no clicks', async ({ page }) => {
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-transitions-'));
  try {
    const got = (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!;
    expect((await api(page, 'PUT', `/api/edits/${id}`, { doc: { ...got.doc, clips: CLIPS }, rev: got.rev })).status).toBe(200);
    expect('transitions' in (await storedDoc(page, id))).toBe(false);
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    const joins = page.getByTestId('edit-join');
    await expect(joins).toHaveCount(3);
    await expect(joins.first()).toHaveAttribute('data-has', '0');

    // Add from the + on the first cut: the default, a 0.5 s cross dissolve; the panel opens on that cut.
    await joins.nth(0).hover();
    await joins.nth(0).click();
    await expect(joins.nth(0)).toHaveAttribute('data-kind', 'dissolve');
    await expect(page.getByTestId('edit-transition-length')).toHaveText('0.5 s');
    await expect(page.getByText('Shows up to', { exact: false })).toBeVisible();
    // Apply to all, then the second becomes a push and the third a dip to black.
    await page.getByTestId('edit-transition-all').click();
    await expect(page.getByTestId('edit-transition-count')).toHaveText('3 of 3');
    await joins.nth(1).click();
    await page.getByTestId('edit-transition-push').click();
    await joins.nth(2).click();
    await page.getByTestId('edit-transition-black').click();
    await expect(joins.nth(1)).toHaveAttribute('data-kind', 'push');
    await expect(joins.nth(2)).toHaveAttribute('data-kind', 'black');
    // Undo and redo the last change.
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(joins.nth(2)).toHaveAttribute('data-kind', 'dissolve');
    await page.keyboard.press('Shift+ControlOrMeta+z');
    await expect(joins.nth(2)).toHaveAttribute('data-kind', 'black');
    await saved(page);

    // Play across the first cut: the clock keeps running; the transition is drawn in its window and only there.
    await seek(page, 3.2);
    await page.waitForTimeout(800);
    await page.keyboard.press('Space');
    const run = await watch(page, 2600);
    await page.keyboard.press('Space');
    const last = run[run.length - 1].t;
    const inWindow = run.filter((s) => s.t > 4 - HALF / 30 + 0.04 && s.t < 4 + HALF / 30 - 0.04);
    const outside = run.filter((s) => s.t < 4 - HALF / 30 - 0.08 || s.t > 4 + HALF / 30 + 0.08);
    process.stdout.write(`\n[play] reached ${last.toFixed(2)} s, waited on ${run.filter((s) => s.waiting).length}/${run.length} frames, drawn in window ${inWindow.filter((s) => s.drawn === 'dissolve').length}/${inWindow.length}, drawn outside ${outside.filter((s) => s.drawn).length}/${outside.length}\n`);
    expect(last).toBeGreaterThan(4.9);
    expect(run.filter((s) => s.waiting).length).toBeLessThan(run.length * 0.25);
    expect(inWindow.length).toBeGreaterThan(3);
    expect(inWindow.filter((s) => s.drawn === 'dissolve').length).toBeGreaterThanOrEqual(inWindow.length - 1);
    expect(outside.filter((s) => s.drawn).length).toBe(0);

    // Reload: all three kept.
    await page.reload();
    await editorUp(page);
    await expect(page.getByTestId('edit-join').nth(2)).toHaveAttribute('data-kind', 'black');
    const doc = await storedDoc(page, id) as unknown as { transitions: Array<{ clip: string; kind: string; dur: number }> };
    expect(doc.transitions.map((t) => [t.clip, t.kind, t.dur])).toEqual([['k1', 'dissolve', 0.5], ['k2', 'push', 0.5], ['k3', 'black', 0.5]]);

    // Export 720p and probe it.
    const video = `${dir}/edit.mp4`;
    const ms = await export720(page, id, video);
    const probe = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,width,height:format=duration', '-of', 'json', video], { encoding: 'utf8' });
    const info = JSON.parse(probe) as { streams: Array<{ nb_read_frames: string; width: number; height: number }>; format: { duration: string } };
    process.stdout.write(`[export] ${(ms / 1000).toFixed(1)} s for 12 s with 3 transitions; ${info.streams[0].nb_read_frames} frames, ${info.format.duration} s, ${info.streams[0].width}x${info.streams[0].height}\n`);
    expect(Number(info.streams[0].nb_read_frames)).toBe(TOTAL + endCardSec() * 30);
    expect(Math.abs(Number(info.format.duration) - TOTAL / 30 - endCardSec())).toBeLessThan(0.05);

    // Preview against export inside each transition (the canvas when paused there), with a 4-frames-off control.
    await page.keyboard.press('Escape');
    const rows: string[] = [];
    // Baseline: away from any transition the preview's tiles (rounded corners, name tags) already differ from the export.
    await showAt(page, 60 / 30);
    await page.locator('[data-canvas]').screenshot({ path: `${dir}/p_60.png`, animations: 'allow' });
    const baseline = ssim(`${dir}/p_60.png`, frameOf(video, 60, `${dir}/e_60.png`));
    rows.push(`baseline (no transition) SSIM ${baseline.toFixed(4)}`);
    let worst = 1;
    let worstGap = 1;
    for (const cut of CUTS) {
      for (const k of [4, 8, 12]) {
        const f = cut.frame - HALF + k;
        await showAt(page, f / 30);
        const shot = `${dir}/p_${f}.png`;
        await page.locator('[data-canvas]').screenshot({ path: shot, animations: 'allow' });
        // Best of the frame and its neighbours: each person's file starts at its own sub-frame offset in the take, so
        // the paused preview may show the frame either side of the export's grid frame (a synthetic clock that wraps
        // between them then costs ~0.05 SSIM in the dark of a dip). The 4-frames-off control stays well apart.
        const matched = Math.max(...[f - 1, f, f + 1].map((n) => ssim(shot, frameOf(video, n, `${dir}/e_${n}.png`))));
        const control = ssim(shot, frameOf(video, f + (k < 8 ? 4 : -4), `${dir}/c_${f}.png`));
        worst = Math.min(worst, matched);
        if (cut.kind !== 'dissolve') worstGap = Math.min(worstGap, matched - control);
        rows.push(`${cut.kind.padEnd(9)} frame ${k}/16  SSIM ${matched.toFixed(4)}  (4 frames off: ${control.toFixed(4)})`);
      }
    }

    // Sound: the biggest step at each cut against the biggest anywhere else.
    const s = samples(video);
    const steps = CUTS.map((c) => stepIn(s, c.frame / 30 - 0.3, c.frame / 30 + 0.3));
    const elsewhere = Math.max(stepIn(s, 0.2, 3.5), stepIn(s, 5, 6.5), stepIn(s, 11, 11.8));
    rows.push(`sound: biggest step at the cuts ${steps.join(', ')}; elsewhere ${elsewhere}`);
    // Export speed: the same edit without transitions.
    const now = (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!;
    const { transitions: _t, ...plain } = now.doc as unknown as Record<string, unknown>;
    expect((await api(page, 'PUT', `/api/edits/${id}`, { doc: plain, rev: now.rev })).status).toBe(200);
    for (const x of await exportsOf(page, id)) await api(page, 'DELETE', `/api/exports/${x.id}`);
    const plainMs = await export720(page, id, `${dir}/plain.mp4`);
    // The export's mid-dissolve frame shows both sides: it is nearer the average of what each side shows there (the same
    // source moments, read from the export without transitions: A's last frame and B's first) than either alone.
    const mid = gray(frameOf(video, 120, `${dir}/mid.png`));
    const a = gray(frameOf(`${dir}/plain.mp4`, 119, `${dir}/a.png`));
    const b = gray(frameOf(`${dir}/plain.mp4`, 120, `${dir}/b.png`));
    const both = { avg: mae(mid, a.map((v, i) => (v + b[i]) / 2)), a: mae(mid, a), b: mae(mid, b) };
    rows.push(`mid-dissolve mean difference: to the average of the sides ${both.avg.toFixed(2)}, to A ${both.a.toFixed(2)}, to B ${both.b.toFixed(2)}`);
    rows.push(`[speed] export with 3 transitions ${(ms / 1000).toFixed(1)} s, without ${(plainMs / 1000).toFixed(1)} s`);
    process.stdout.write(`${rows.join('\n')}\n[compare] worst preview-vs-export SSIM inside a transition ${worst.toFixed(4)}\n`);
    // Inside a transition the preview matches the export at least as well as it does with no transition, and better than
    // 4 frames off (a dissolve of slowly moving faces looks alike 4 frames apart, so its control is printed only).
    expect(worst).toBeGreaterThan(baseline - 0.05);
    expect(worstGap).toBeGreaterThan(0.1);
    // Both sides show: the frame is not side B alone (nor A alone: nearer the blend than to A). The sides' own frames
    // at that moment are handles past the cut, not exactly frames 119/120 of the plain export, so how close it sits to
    // the plain average depends on how much the test camera moved; outside transitions the two exports are identical.
    expect(both.b).toBeGreaterThan(1);
    expect(both.avg).toBeLessThan(both.a);
    for (const st of steps) expect(st).toBeLessThanOrEqual(Math.max(400, elsewhere * 1.5));
  } finally {
    await cleanUp(page, takeId);
    if (!process.env.E2E_KEEP_FRAMES) fs.rmSync(dir, { recursive: true, force: true });
  }
});
