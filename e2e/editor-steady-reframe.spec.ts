import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved, seek } from './support/editor';

/**
 * Steady picture and Keep in frame (backend services/footage/, editor picture panel "Motion") on real
 * uploads, each added through the Library into a new show that is deleted at the end:
 * 1. A shaken clip (a still textured scene with a white marker, moved by up to 16 px a frame) is set to
 *    Steady picture: Light. The panel says "Preparing steady picture… n%", then "Showing the steady
 *    picture."; the preview asks for `?v=steady-light`; a 16:9 export is decoded and the marker's
 *    frame-to-frame movement is measured: far lower than in the original.
 * 2. A wide clip with a bright subject that crosses the room is put on a 9:16 canvas and Keep in frame
 *    is turned on: the server finds the subject, the edit stores keyframes, the preview's picture moves
 *    with the subject, and a 9:16 export keeps the subject inside the middle of every frame (a fixed
 *    centre crop loses them). Untouched, the same edit keeps its docHash.
 * Needs python3 with OpenCV on the API host for part 2 (else the panel says it is not available and the
 * test is skipped from there).
 */

const SHOW = `E2E steady ${Date.now()}`;
const RENDER_MS = 480_000;

function makeShaky(): string {
  const out = test.info().outputPath('shaky clip.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i',
    "nullsrc=s=800x600:r=30,geq=lum='40+120*random(1)':cb=128:cr=128,boxblur=2,drawbox=x=360:y=260:w=80:h=80:c=white:t=fill,trim=end_frame=1,loop=loop=239:size=1:start=0,setpts=N/30/TB",
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8',
    '-vf', "crop=640:480:x='80+48*(random(1)-0.5)+24*sin(n*0.7)':y='60+36*(random(2)-0.5)',format=yuv420p",
    '-c:v', 'libx264', '-crf', '16', '-preset', 'veryfast', '-c:a', 'aac', '-shortest', out]);
  return out;
}

function makeWide(): string {
  const out = test.info().outputPath('wide room.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "nullsrc=s=1280x720:r=30:d=8,geq=lum='60+30*sin(X/11)*cos(Y/13)':cb=128:cr=128",
    '-f', 'lavfi', '-i', 'color=c=white:s=120x220:r=30:d=8', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=8',
    '-filter_complex', "[0][1]overlay=x='if(lt(t,2),160,if(lt(t,5),160+(t-2)/3*840,1000))':y=240,format=yuv420p[v]",
    '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-c:a', 'aac', '-shortest', out]);
  return out;
}

/** Centre of the bright spot in each frame of a file (grey), or null. */
function spots(file: string, w: number, h: number): Array<[number, number] | null> {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
  const out: Array<[number, number] | null> = [];
  for (let o = 0; o + w * h <= raw.length; o += w * h) {
    let sx = 0; let sy = 0; let n = 0;
    for (let i = 0; i < w * h; i++) if (raw[o + i] > 210) { sx += i % w; sy += Math.floor(i / w); n++; }
    out.push(n ? [sx / n, sy / n] : null);
  }
  return out;
}
const meanStep = (pts: Array<[number, number] | null>) => {
  const d: number[] = [];
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1]; const b = pts[i]; if (a && b) d.push(Math.hypot(b[0] - a[0], b[1] - a[1])); }
  return d.reduce((s, x) => s + x, 0) / Math.max(1, d.length);
};
const note = (type: string, description: string) => { test.info().annotations.push({ type, description }); process.stdout.write(`  ${type}: ${description}\n`); };

async function addFiles(page: Page, files: string[]): Promise<{ showId: string; takes: Array<{ id: string; title: string }> }> {
  await page.goto('/dashboard/library');
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add recordings' });
  await dialog.getByLabel('Show').selectOption({ label: 'New show…' });
  await dialog.getByLabel('Name of the new show').fill(SHOW);
  await dialog.locator('input[type=file]').setInputFiles(files);
  await dialog.getByRole('button', { name: new RegExp(`^Add ${files.length} files?`) }).click();
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 180_000 });
  await dialog.getByRole('button', { name: 'Done' }).click();
  type Item = { showId: string; showName: string; takes: Array<{ id: string; title: string }> };
  // Each added file is its own entry in the Library: gather the takes of every entry of this show.
  let mine: Item[] = [];
  await expect.poll(async () => {
    mine = (((await api(page, 'GET', '/api/library')).body as unknown as { items?: Item[] }).items ?? []).filter((i) => i.showName === SHOW);
    return mine.reduce((n, i) => n + (i.takes?.length ?? 0), 0);
  }, { timeout: 120_000 }).toBe(files.length);
  return { showId: mine[0].showId, takes: mine.flatMap((i) => i.takes) };
}

async function openEdit(page: Page, takeId: string, name: string): Promise<string> {
  let made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name });
  await expect.poll(async () => {
    if (made.status !== 201) made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name });
    return made.status;
  }, { timeout: 300_000, intervals: [3000] }).toBe(201);
  const editId = made.body!.edit!.id;
  await page.goto(`/dashboard/edit/${editId}`);
  await editorUp(page);
  return editId;
}

async function exportVideo(page: Page, editId: string, name: string): Promise<string> {
  const started = await api(page, 'POST', `/api/edits/${editId}/exports`, { kind: 'video', resolution: '720p' });
  expect(started.status).toBe(202);
  const id = (started.body as unknown as { export: { id: string } }).export.id;
  type Row = { id: string; status: string };
  await expect.poll(async () => (((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: Row[] }).exports.find((e) => e.id === id)?.status), { timeout: RENDER_MS, intervals: [3000] }).toBe('ready');
  const link = ((await api(page, 'GET', `/api/exports/${id}/download`)).body as unknown as { files: Array<{ url: string }> }).files[0];
  const res = await page.request.get(link.url);
  expect(res.ok()).toBe(true);
  const to = test.info().outputPath(name);
  fs.writeFileSync(to, await res.body());
  return to;
}

async function openPicture(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'People' }).click();
  await page.getByTestId('edit-person-picture').first().click();
  await expect(page.getByTestId('picture-panel')).toBeVisible();
}

test('steady picture and keep in frame: made in the background, seen in the preview, the same in exports', async ({ page }) => {
  test.setTimeout(1_800_000);
  const shaky = makeShaky();
  const wide = makeWide();
  await signIn(page);
  let showId = '';
  try {
    const added = await addFiles(page, [shaky, wide]);
    showId = added.showId;
    const shakyTake = added.takes.find((t) => /shaky/.test(t.title)) ?? added.takes[0];
    const wideTake = added.takes.find((t) => /wide/.test(t.title)) ?? added.takes[1];

    // 1. Steady picture.
    const steadyEdit = await openEdit(page, shakyTake.id, 'E2E steady');
    const untouched = (await api(page, 'GET', `/api/edits/${steadyEdit}`)).body!.edit! as unknown as { docHash: string };
    await openPicture(page);
    const steadyRequest = page.waitForRequest((r) => /\/api\/stream\/track\/[a-f0-9]+\?v=steady-light/.test(r.url()), { timeout: 300_000 });
    await page.getByTestId('picture-steady').getByRole('radio', { name: 'Light' }).click();
    await saved(page);
    const status = page.getByTestId('picture-steady-status');
    await expect(status).toContainText(/Preparing steady picture|Showing the steady picture/, { timeout: 30_000 });
    await page.screenshot({ path: test.info().outputPath('steady-preparing.png') });
    await expect(status).toHaveText('Showing the steady picture.', { timeout: 300_000 });
    expect((await (await steadyRequest).response())?.status() ?? 0).toBeLessThan(300);
    await page.screenshot({ path: test.info().outputPath('steady-ready.png') });
    const steadyFile = await exportVideo(page, steadyEdit, 'steady.mp4');
    const before = meanStep(spots(shaky, 320, 240));
    const after = meanStep(spots(steadyFile, 320, 180));
    note('steady', `marker moves ${before.toFixed(2)} px a frame in the upload, ${after.toFixed(2)} px in the export`);
    expect(after).toBeLessThan(before * 0.35);
    // Turning it off gives back the very document the edit had.
    await page.getByTestId('picture-steady').getByRole('radio', { name: 'Off' }).click();
    await saved(page);
    expect(((await api(page, 'GET', `/api/edits/${steadyEdit}`)).body!.edit! as unknown as { docHash: string }).docHash).toBe(untouched.docHash);

    // 2. Keep in frame on a 9:16 canvas.
    const frameEdit = await openEdit(page, wideTake.id, 'E2E reframe');
    await page.getByRole('radio', { name: '9:16' }).click();
    await saved(page);
    await openPicture(page);
    const follow = page.getByTestId('picture-follow');
    await follow.getByRole('switch', { name: 'Keep in frame' }).click();
    const line = page.getByTestId('picture-follow-status');
    await expect(line).toContainText(/Finding where they are|Following|not available/, { timeout: 60_000 });
    if (/not available/.test((await line.textContent()) ?? '')) test.skip(true, 'the API host has no python3 with OpenCV');
    await expect(follow).not.toHaveAttribute('data-keys', '0', { timeout: 300_000 });
    await saved(page);
    const doc = (await api(page, 'GET', `/api/edits/${frameEdit}`)).body!.edit!.doc as unknown as { people: Record<string, { camera?: { follow?: { keys: number[][] } } }> };
    const keys = Object.values(doc.people).find((p) => p.camera?.follow)?.camera?.follow?.keys ?? [];
    expect(keys.length).toBeGreaterThan(1);
    // The preview's picture moves with the subject: its left edge is far apart at 1 s and 7 s.
    await seek(page, 1);
    await page.waitForTimeout(800);
    const leftAt = () => page.locator('[data-canvas] [data-picture="set"] > div').first().evaluate((el) => (el as HTMLElement).style.left);
    const early = parseFloat(await leftAt());
    await seek(page, 7);
    await page.waitForTimeout(800);
    const late = parseFloat(await leftAt());
    expect(Math.abs(late - early)).toBeGreaterThan(40);
    await page.screenshot({ path: test.info().outputPath('reframe-preview.png') });
    const framed = await exportVideo(page, frameEdit, 'reframe.mp4');
    const pts = spots(framed, 90, 160);
    const inBand = pts.filter((p) => p && p[0] >= 18 && p[0] <= 72).length;
    note('reframe', `subject in the middle 60% of the 9:16 export in ${inBand} of ${pts.length} frames, ${keys.length} keyframes`);
    expect(pts.every((p) => p !== null)).toBe(true);
    expect(inBand / pts.length).toBeGreaterThan(0.9);
  } finally {
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
