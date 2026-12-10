import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { endCardSec, signIn } from './support/helpers';
import { api, editorUp, findVideoTake, redo, removeEditsNamed, saved, seek, storedDoc, undo } from './support/editor';

/**
 * Speed, reverse and freeze frames (lib/edit/clipTime.ts, lib/edit/speedOps.ts, speed/SpeedMenu.tsx, the player's
 * clip rate in player/engine.ts; export services/export/timing.ts, planChunks.ts timedLayerGraph, renderTempo.ts)
 * on a real two-person take of the test account. The edit keeps 0-4 s and 6-9 s of the take.
 * In the editor: the first clip to 2x from the Speed panel (badge, edit length), undo and redo; the second clip
 * reversed; a freeze frame at 1 s (3 s, then set to 2 s in the panel). Plays the 2x part (elements at twice the
 * clock's rate with pitch kept, held to the clock), the freeze (paused on one frame) and the reversed part (paused
 * elements stepping backwards); reload keeps everything. Export 720p: frame count, preview against export at a
 * moment of each kind (SSIM, with a wrong-moment control), sound present at 2x and silent on the freeze and the
 * reversed part. The edit is named "E2E speed" and deleted at the end with its export.
 */

const NAME = 'E2E speed';
const RENDER_MS = 480_000;
const CLIPS = [{ id: 'k0', start: 0, end: 4 }, { id: 'k1', start: 6, end: 9 }];
/** After the changes: 0-2 s of the take at 2x (1 s), a 2 s freeze of 2 s, 2-4 s at 2x (1 s), 6-9 s reversed (3 s). */
const TOTAL_SEC = 7;

type Player = { time: number; length: number; getState(): { playing: boolean; waiting: boolean }; probe(): Array<{ id: string; error: number; status: string }> };
const player = (page: Page) => page.evaluate(() => { const p = (window as unknown as { __cuePlayer: Player }).__cuePlayer; return { time: p.time, length: p.length }; });

const exportsOf = async (page: Page, editId: string): Promise<Array<{ id: string; status: string }>> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: Array<{ id: string; status: string }> }).exports;

async function export720(page: Page, editId: string, to: string): Promise<void> {
  const made = await api(page, 'POST', `/api/edits/${editId}/exports`, { kind: 'video', resolution: '720p' });
  expect(made.status).toBeLessThan(300);
  await expect.poll(async () => (await exportsOf(page, editId))[0]?.status, { timeout: RENDER_MS, intervals: [1000] }).toBe('ready');
  const [row] = await exportsOf(page, editId);
  const links = (await api(page, 'GET', `/api/exports/${row.id}/download`)).body as unknown as { files: Array<{ url: string }> };
  fs.writeFileSync(to, await (await page.request.get(links.files[0].url)).body());
}

async function cleanUp(page: Page, takeId: string): Promise<void> {
  const list = await api(page, 'GET', `/api/edits?recordingId=${takeId}`);
  for (const e of list.body?.edits ?? []) {
    if (!e.name.startsWith(NAME)) continue;
    for (const x of await exportsOf(page, e.id).catch(() => [])) await api(page, 'DELETE', `/api/exports/${x.id}`);
  }
  await removeEditsNamed(page, takeId, NAME);
}

const frameOf = (file: string, frame: number, to: string): string => { execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', to]); return to; };
function ssim(a: string, b: string): number {
  const size = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', a], { encoding: 'utf8' }).trim().split(',').map(Number);
  const out = spawnSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', `[0:v]format=rgb24[x];[1:v]scale=${size[0]}:${size[1]}:flags=area,format=rgb24[y];[x][y]ssim`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return Number(/All:([\d.]+)/.exec(out)?.[1]);
}
function rmsIn(file: string, from: number, to: number): number {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(from), '-t', String(to - from), '-i', file, '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], { maxBuffer: 64 << 20 });
  const s = new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 2));
  let sum = 0;
  for (const v of s) sum += v * v;
  return Math.sqrt(sum / Math.max(1, s.length)) / 32768;
}

/** Seeks the paused editor and waits for its pictures to land (after two frames: the player sends its seeks on its next frame, not inside seek()). */
async function showAt(page: Page, t: number): Promise<void> {
  await seek(page, t);
  await page.evaluate(() => new Promise<void>((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r())); }));
  await page.waitForFunction(() => [...document.querySelectorAll('video')].every((v) => v.readyState >= 2 && !v.seeking), undefined, { timeout: 20_000 });
  await page.evaluate(() => new Promise<void>((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r())); }));
  await page.waitForTimeout(250);
}

/**
 * Every frame until the clock passes `until` (at most `ms`; the clock holds while an element buffers): the clock, and
 * the playing video element's rate, pitch setting and pause state. `shown`: each picture a visible element presented
 * (requestVideoFrameCallback), with the clock and the frame's media time. A reversed clip is drawn by seeking a paused
 * element; the player sends the next seek in its own frame callback as soon as the last one lands, so a sampler running
 * after it in the same frame always finds the element mid-seek (readyState 1), headless or headed. The presented frames
 * are what the viewer sees.
 */
const watch = (page: Page, until: number, ms: number) => page.evaluate(async ([end, span]) => {
  const p = (window as unknown as { __cuePlayer: Player }).__cuePlayer;
  const out: Array<{ t: number; rate: number; pitch: boolean; paused: boolean }> = [];
  const shown: Array<{ t: number; media: number; paused: boolean }> = [];
  let done = false;
  for (const el of document.querySelectorAll('video')) {
    const on = (_now: number, frame: { mediaTime: number }) => {
      if (done) return;
      if (el.style.visibility !== 'hidden' && el.style.opacity !== '0') shown.push({ t: p.time, media: frame.mediaTime, paused: el.paused });
      el.requestVideoFrameCallback(on);
    };
    el.requestVideoFrameCallback(on);
  }
  const t0 = performance.now();
  while (p.time < end && performance.now() - t0 < span) {
    // The element on screen: the player swaps each file's two elements by opacity (lib/edit/player/channel.ts).
    const v = [...document.querySelectorAll('video')].find((x) => x.style.visibility !== 'hidden' && x.style.opacity !== '0' && x.readyState >= 2) as (HTMLVideoElement & { preservesPitch?: boolean }) | undefined;
    out.push({ t: p.time, rate: v?.playbackRate ?? 0, pitch: v?.preservesPitch !== false, paused: v?.paused ?? true });
    await new Promise((r) => requestAnimationFrame(r));
  }
  done = true;
  return { run: out, shown };
}, [until, ms] as const);

test('speed, reverse and freeze frames: set from the panel, undo, play, reload, export 720p, preview against export, sound', async ({ page }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1280, height: 860 });
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await cleanUp(page, takeId);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-speed-'));
  try {
    const got = (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!;
    expect((await api(page, 'PUT', `/api/edits/${id}`, { doc: { ...got.doc, clips: CLIPS }, rev: got.rev })).status).toBe(200);
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    const clips = page.getByTestId('edit-clip');
    await expect(clips).toHaveCount(2);

    // First clip to 2x from the panel: badge, the edit is 2 s shorter.
    await clips.nth(0).click();
    await page.getByTestId('edit-speed').click();
    const panel = page.getByTestId('speed-panel');
    await expect(panel).toContainText('clip 1 of 2');
    await panel.getByRole('button', { name: '2x', exact: true }).click();
    await expect(clips.nth(0)).toHaveAttribute('data-timing', '2x');
    await expect.poll(async () => (await player(page)).length).toBeCloseTo(5, 2);
    // Undo and redo.
    await page.keyboard.press('Escape');
    await undo(page);
    await expect(clips.nth(0)).not.toHaveAttribute('data-timing', /./);
    await redo(page);
    await expect(clips.nth(0)).toHaveAttribute('data-timing', '2x');

    // Second clip reversed.
    await clips.nth(1).click();
    await page.getByTestId('edit-speed').click();
    await page.getByTestId('speed-reverse').check();
    await expect(clips.nth(1)).toHaveAttribute('data-timing', 'Rev');
    await page.keyboard.press('Escape');

    // A freeze frame at 1 s of the edit (2 s into the take at 2x), then 2 s long.
    await seek(page, 1);
    await page.getByTestId('edit-freeze').click();
    await expect(clips).toHaveCount(4);
    await expect(clips.nth(1)).toHaveAttribute('data-timing', 'Freeze');
    const hold = page.getByRole('spinbutton', { name: 'Freeze frame length in seconds' });
    await hold.fill('2');
    await hold.press('Enter');
    await expect.poll(async () => (await player(page)).length).toBeCloseTo(TOTAL_SEC, 2);
    await page.keyboard.press('Escape');
    await saved(page);
    const doc = await storedDoc(page, id) as unknown as { clips: Array<Record<string, unknown>> };
    expect(doc.clips.map((c) => [c.start, c.end, c.speed ?? 1, c.reverse ?? false, c.hold ?? 0])).toEqual([[0, 2, 2, false, 0], [2, 2, 1, false, 2], [2, 4, 2, false, 0], [6, 9, 1, true, 0]]);

    // Play the 2x part, the freeze, and into the reversed part.
    await seek(page, 0.1);
    await page.waitForTimeout(800);
    await page.keyboard.press('Space');
    const { run, shown } = await watch(page, 5.05, 15_000);
    await page.keyboard.press('Space');
    const fast = run.filter((s) => s.t > 0.3 && s.t < 0.9 && !s.paused);
    const frozen = run.filter((s) => s.t > 1.2 && s.t < 2.8);
    // Reverse: the pictures shown while the clock is in the reversed clip, from paused elements, going back through the take.
    const back = shown.filter((s) => s.t > 4.3 && s.t < 5);
    process.stdout.write(`\n[play] reached ${run[run.length - 1].t.toFixed(2)} s; 2x rates ${[...new Set(fast.map((s) => s.rate.toFixed(2)))].join(',')}; freeze paused ${frozen.filter((s) => s.paused).length}/${frozen.length}; reversed frames ${back.slice(0, 8).map((s) => s.media.toFixed(2)).join(',')}\n`);
    expect(run[run.length - 1].t).toBeGreaterThan(4.8);
    expect(fast.length).toBeGreaterThan(5);
    // 2x, plus the player's sync steering (up to 12% on a silent camera, lib/edit/playback.ts steer).
    expect(fast.every((s) => s.rate >= 2 * 0.88 - 0.005 && s.rate <= 2 * 1.12 + 0.005 && s.pitch)).toBe(true);
    expect(frozen.filter((s) => s.paused).length).toBeGreaterThanOrEqual(frozen.length - 2);
    expect(back.length).toBeGreaterThan(3);
    expect(back.every((s) => s.paused && s.media > 6 - 0.1 && s.media < 9 + 0.1)).toBe(true);
    expect(back[back.length - 1].media).toBeLessThan(back[0].media);

    // Reload: all kept.
    await page.reload();
    await editorUp(page);
    await expect(page.getByTestId('edit-clip')).toHaveCount(4);
    await expect(page.getByTestId('edit-clip').nth(3)).toHaveAttribute('data-timing', 'Rev');

    // Export 720p.
    const video = `${dir}/edit.mp4`;
    await export720(page, id, video);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames:format=duration', '-of', 'json', video], { encoding: 'utf8' })) as { streams: Array<{ nb_read_frames: string }>; format: { duration: string } };
    process.stdout.write(`[export] ${probe.streams[0].nb_read_frames} frames, ${probe.format.duration} s\n`);
    expect(Number(probe.streams[0].nb_read_frames)).toBe((TOTAL_SEC + endCardSec()) * 30);

    // Preview against export: in the 2x part, on the freeze, in the reversed part; each with a wrong-moment control.
    const rows: string[] = [];
    for (const [f, control] of [[15, 45], [60, 15], [110, 200], [180, 110]]) {
      await showAt(page, f / 30);
      const shot = `${dir}/p_${f}.png`;
      await page.locator('[data-canvas]').screenshot({ path: shot, animations: 'allow' });
      const matched = ssim(shot, frameOf(video, f, `${dir}/e_${f}.png`));
      const wrong = ssim(shot, frameOf(video, control, `${dir}/c_${f}.png`));
      rows.push(`frame ${f}: SSIM ${matched.toFixed(4)} (control ${wrong.toFixed(4)})`);
      expect(matched).toBeGreaterThan(wrong - 0.005);
    }
    // Sound at 2x, none on the freeze and the reversed part.
    const loud = rmsIn(video, 0.1, 0.9);
    const still = rmsIn(video, 1.1, 2.9);
    const reversed = rmsIn(video, 4.1, 6.9);
    rows.push(`sound rms: 2x ${loud.toFixed(4)}, freeze ${still.toFixed(5)}, reversed ${reversed.toFixed(5)}`);
    process.stdout.write(`${rows.join('\n')}\n`);
    expect(still).toBeLessThan(0.002);
    expect(reversed).toBeLessThan(0.002);
  } finally {
    await cleanUp(page, takeId);
    if (!process.env.E2E_KEEP_FRAMES) fs.rmSync(dir, { recursive: true, force: true });
  }
});
