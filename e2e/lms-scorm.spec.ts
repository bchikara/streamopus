import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Frame, Page } from '@playwright/test';
import { API_URL, E2E, mongo, signIn } from './support/helpers';
import { api, editorUp } from './support/editor';
import { readPackZip } from '../backend/src/utils/packZip';
import { validateScorm } from '../backend/src/utils/scormValidate';
import { acceptedSets, refusedCalls, scormRuntimeHtml, type ScormCall } from '../backend/src/services/lms/__checks__/scormStub';

/**
 * Export for LMS (adv-scorm-lms; components/tape/lms/, backend services/lms/):
 * a short clip is added to the test show, made into an edit and exported as
 * an MP4 from the export sheet; the row's LMS button opens the panel, which
 * offers SCORM 1.2 with the video inside by default; Make package builds it,
 * Download saves the zip. The zip opens with the strict reader and its
 * manifest passes the SCORM checks; unpacked and launched in the runtime stub
 * (the SCORM 1.2 API recording every call), the video is played and the
 * course reports `completed` only once 90% was watched, then finishes cleanly
 * on unload with no call refused. The take and edit are deleted at the end.
 */

const NAME = 'E2E LMS course';
const PROJECT = '6af40471c845a38a4dc6ee18';
const RENDER_MS = 480_000;

async function addTake(page: Page): Promise<string> {
  const token = await page.evaluate(() => localStorage.getItem('token'));
  const up = await page.request.post(`${API_URL}/api/upload`, {
    headers: { Authorization: `Bearer ${token ?? ''}` },
    multipart: { projectId: PROJECT, name: NAME, file: { name: 'lms-course.mp4', mimeType: 'video/mp4', buffer: fs.readFileSync(path.join(__dirname, 'fixtures/short-clip.mp4')) } },
  });
  expect(up.ok()).toBe(true);
  const take = ((await up.json()) as { recordingId: string }).recordingId;
  await expect.poll(() => mongo(`const r=db.recordings.findOne({_id:ObjectId("${take}")}); print(r && r.prep ? r.prep.state : "ready")`), { timeout: 120_000 }).toBe('ready');
  return take;
}

function serve(root: string): Promise<http.Server> {
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.vtt': 'text/vtt', '.mp4': 'video/mp4', '.xml': 'application/xml' };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/lms') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(scormRuntimeHtml('/pkg/index.html')); return; }
    const file = path.join(root, url.pathname.replace(/^\/pkg\//, ''));
    if (!url.pathname.startsWith('/pkg/') || !file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    const body = fs.readFileSync(file);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const type = types[path.extname(file)] ?? 'application/octet-stream';
    if (!range) { res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': body.length }); res.end(body); return; }
    const from = Number(range[1]);
    const to = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
    res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${body.length}`, 'content-length': to - from + 1 });
    res.end(body.subarray(from, to + 1));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function courseFrame(page: Page): Promise<Frame> {
  await expect.poll(async () => {
    const f = page.frames().find((x) => x.url().endsWith('/pkg/index.html'));
    return f ? f.evaluate(() => Boolean((window as unknown as { cuePlayer?: unknown }).cuePlayer)).catch(() => false) : false;
  }, { timeout: 30_000 }).toBe(true);
  return page.frames().find((x) => x.url().endsWith('/pkg/index.html')) as Frame;
}

const calls = (page: Page): Promise<ScormCall[]> => page.evaluate(() => (window as unknown as { scormCalls: ScormCall[] }).scormCalls);
const status = async (page: Page): Promise<string> => page.evaluate(() => (window as unknown as { scormData: Record<string, string> }).scormData['cmi.core.lesson_status']);

test('export for LMS: a short edit as SCORM 1.2, unzipped, played to 90% in a runtime stub, reports completed', async ({ page, browser }) => {
  test.setTimeout(900_000);
  await signIn(page);
  const take = await addTake(page);
  const made = await api(page, 'POST', '/api/edits', { recordingId: take, name: NAME });
  expect(made.status).toBe(201);
  const editId = made.body!.edit!.id;
  const out = test.info().outputPath('course');
  let server: http.Server | null = null;
  try {
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await page.getByTestId('export-open').click();
    const sheet = page.getByRole('dialog', { name: 'Export' });
    await sheet.getByTestId('export-start').click();
    const row = sheet.getByTestId('export-row').first();
    await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
    await expect(row).toHaveAttribute('data-kind', 'video');

    // The LMS panel: SCORM 1.2 and the video inside by default.
    await row.getByTestId('export-lms-toggle').click();
    const panel = row.getByTestId('lms-panel');
    await expect(panel.getByTestId('lms-version-scorm12')).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByTestId('lms-mode-embedded')).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByTestId('lms-percent')).toHaveValue('90');
    await panel.getByTestId('lms-make').click();
    const pkg = panel.getByTestId('lms-package').first();
    await expect(pkg).toHaveAttribute('data-status', 'ready', { timeout: 180_000 });
    await expect(pkg).toContainText('SCORM 1.2 · Video inside · completes at 90%');
    const [download] = await Promise.all([page.waitForEvent('download'), pkg.getByTestId('lms-download').click()]);
    const zipPath = test.info().outputPath('course.zip');
    await download.saveAs(zipPath);
    expect(download.suggestedFilename()).toMatch(/-scorm12\.zip$/);

    // Unzip with the strict reader; the manifest passes the SCORM checks.
    const zip = readPackZip(fs.readFileSync(zipPath), { maxFiles: 20, maxFileBytes: 500 * 1024 * 1024, maxTotalBytes: 500 * 1024 * 1024, maxRatio: 1000 });
    expect(zip.ok).toBe(true);
    if (!zip.ok) return;
    const names = zip.files.map((f) => f.path).filter((n) => n !== 'imsmanifest.xml');
    const manifest = zip.files.find((f) => f.path === 'imsmanifest.xml')?.data.toString('utf8') ?? '';
    expect(validateScorm(manifest, 'scorm12', names)).toMatchObject({ ok: true, errors: [] });
    expect(names).toEqual(expect.arrayContaining(['index.html', 'course.js', 'player.js', 'player.css', 'video.mp4']));
    fs.mkdirSync(out, { recursive: true });
    for (const f of zip.files) fs.writeFileSync(path.join(out, f.path), f.data);

    // Launched in the stub runtime, played: completed is reported once 90% was watched.
    server = await serve(out);
    const port = (server.address() as { port: number }).port;
    const learner = await browser.newPage();
    await learner.goto(`http://127.0.0.1:${port}/lms`);
    const course = await courseFrame(learner);
    await course.evaluate(async () => { const v = document.getElementById('cue-video') as HTMLVideoElement; v.muted = true; v.playbackRate = 2; await v.play(); });
    let atCompletion = 0;
    await expect.poll(async () => {
      if ((await status(learner)) !== 'completed') return false;
      atCompletion = await course.evaluate(() => (window as unknown as { cuePlayer: { watchedPercent(): number } }).cuePlayer.watchedPercent());
      return true;
    }, { timeout: 120_000 }).toBe(true);
    expect(atCompletion).toBeGreaterThanOrEqual(90);
    await expect(course.locator('#cue-status')).toHaveText(/Completed/);
    await learner.evaluate(() => document.getElementById('sco')?.remove());
    const c = await calls(learner);
    expect(c[0]?.fn).toBe('LMSInitialize');
    expect(c[c.length - 1]?.fn).toBe('LMSFinish');
    const statuses = acceptedSets(c).filter(([k]) => k === 'cmi.core.lesson_status').map(([, v]) => v);
    expect(statuses[0]).toBe('incomplete');
    expect(statuses).toContain('completed');
    expect(refusedCalls(c)).toEqual([]);
    await learner.close();
  } finally {
    server?.close();
    await api(page, 'DELETE', `/api/edits/${editId}`);
    await api(page, 'DELETE', `/api/recordings/${take}`);
    mongo(`db.lmspackages.deleteMany({userId:db.users.findOne({email:"${E2E.email}"})._id})`);
  }
});
