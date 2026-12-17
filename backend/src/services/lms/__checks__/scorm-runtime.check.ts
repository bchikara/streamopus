/**
 * Export for LMS packages played in a headless SCORM runtime (adv-scorm-lms): a 12 s video becomes a
 * SCORM 1.2 package and a SCORM 2004 package with a quiz (services/lms/build.ts writePackageFiles +
 * zipPackage, no storage), each read back with the strict zip reader and its manifest checked
 * (utils/scormValidate.ts), unpacked, and served with the runtime stub (scormStub.ts) to headless
 * Chrome (Chromium with a VP9 file when Chrome is not installed):
 *   - 1.2: played to the end at 4x: Initialize first, incomplete then completed once 90% was watched,
 *     never earlier; on unload LMSFinish once with a valid session time and a normal exit; no call refused;
 *   - 1.2: seeking straight to the end does not complete it; the exit is suspend, progress kept in
 *     suspend_data and the place in lesson_location; reopening resumes there with the same progress;
 *   - 2004: completion_status completed and progress_measure >= 0.9, the quiz appears, right answers
 *     report success_status passed and score.scaled 1, Terminate with an ISO 8601 session time;
 *   - without an LMS the course still plays and says progress is not saved;
 *   - chapters are buttons that seek, captions are a default track, the hostile title is text.
 *
 *   run:   npx tsx src/services/lms/__checks__/scorm-runtime.check.ts   (needs ffmpeg and Playwright's browsers)
 */
import os from 'os';
import path from 'path';
import http from 'http';
import { execFileSync } from 'child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises';
import { chromium, type Browser, type Frame, type Page } from '@playwright/test';
import { writePackageFiles, zipPackage } from '../packageFiles';
import { readPackZip } from '../../../utils/packZip';
import { validateScorm } from '../../../utils/scormValidate';
import { acceptedSets, refusedCalls, scormRuntimeHtml, type ScormCall } from './scormStub';
import type { LmsSource } from '../source';
import type { ScormVersion } from '../../../utils/lmsRules';

let failed = 0;
const t = (name: string, ok: boolean): void => { if (!ok) failed++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`); };

const TITLE = 'Safety 101 <img src=x onerror=alert(1)>';
const source = (key: string): LmsSource => ({
  kind: 'export', ownerId: 'u', projectId: 'p', exportId: 'e', webinarId: null, sessionId: null, recordingId: null, editId: null, title: TITLE,
  video: { key, name: 'v.mp4', sizeBytes: 1, durationSec: 12 }, chapters: [{ start: 0, title: 'Intro' }, { start: 6, title: 'Part two' }],
  captions: { cues: [{ start: 0, end: 5, text: 'Hello learners' }] },
  quiz: [{ question: 'Pick B', multi: false, options: [{ id: 'pa', label: 'A' }, { id: 'pb', label: 'B' }], correct: ['pb'] }],
  privacy: [],
});

async function makeVideo(dir: string, h264: boolean): Promise<string> {
  const out = path.join(dir, h264 ? 'h264.mp4' : 'vp9.mp4');
  const codec = h264 ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'] : ['-c:v', 'libvpx-vp9', '-b:v', '200k', '-c:a', 'libopus'];
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=12:size=320x240:rate=15', '-f', 'lavfi', '-i', 'sine=duration=12', ...codec, '-shortest', '-movflags', '+faststart', out]);
  return out;
}

async function buildAndUnpack(version: ScormVersion, quiz: boolean, video: string, root: string): Promise<string> {
  const work = await mkdtemp(path.join(os.tmpdir(), 'cue-lms-pkg-'));
  const plan = { version, title: TITLE, passPercent: 90, quiz, videoSrc: null };
  const files = await writePackageFiles(source('unused'), plan, work, { captionsVtt: 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:05.000\nHello learners\n', fetchVideo: (to) => copyFile(video, to) });
  const zipPath = path.join(work, 'p.zip');
  await zipPackage(files, 'cue-check', plan, quiz, zipPath);
  const read = readPackZip(await readFile(zipPath), { maxFiles: 20, maxFileBytes: 200 * 1024 * 1024, maxTotalBytes: 400 * 1024 * 1024, maxRatio: 1000 });
  t(`${version}: zip opens with the strict reader`, read.ok);
  if (!read.ok) throw new Error(read.message);
  const names = read.files.map((f) => f.path);
  const manifest = read.files.find((f) => f.path === 'imsmanifest.xml');
  const v = validateScorm(manifest?.data.toString('utf8') ?? '', version, names.filter((n) => n !== 'imsmanifest.xml'));
  t(`${version}: manifest at the root passes the SCORM checks`, Boolean(manifest) && v.ok && v.warnings.length === 0);
  t(`${version}: files are the player, settings, captions and video`, ['captions.vtt', 'course.js', 'imsmanifest.xml', 'index.html', 'player.css', 'player.js', 'video.mp4'].every((n) => names.includes(n)));
  const out = path.join(root, version);
  await mkdir(out, { recursive: true });
  for (const f of read.files) await writeFile(path.join(out, f.path), f.data);
  await rm(work, { recursive: true, force: true });
  return out;
}

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.vtt': 'text/vtt', '.mp4': 'video/mp4', '.xml': 'application/xml' };

function serve(root: string, seeds: Map<string, Record<string, string>>): Promise<http.Server> {
  const server = http.createServer((req, res) => { void handle(root, seeds, req, res); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function handle(root: string, seeds: Map<string, Record<string, string>>, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://x');
  const lms = /^\/lms\/(scorm12|scorm2004)\/(\w+)$/.exec(url.pathname);
  if (lms) { res.writeHead(200, { 'content-type': 'text/html' }); res.end(scormRuntimeHtml(`/pkg/${lms[1]}/index.html`, seeds.get(lms[2]) ?? {})); return; }
  const file = path.join(root, url.pathname.replace(/^\/pkg\//, ''));
  if (!url.pathname.startsWith('/pkg/') || !file.startsWith(root) || file.includes('..')) { res.writeHead(404); res.end(); return; }
  try {
    const body = await readFile(file);
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (!range) { res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': body.length }); res.end(body); return; }
    const from = Number(range[1]);
    const to = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
    res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${body.length}`, 'content-length': to - from + 1 });
    res.end(body.subarray(from, to + 1));
  } catch { res.writeHead(404); res.end(); }
}

const calls = (page: Page): Promise<ScormCall[]> => page.evaluate(() => (window as unknown as { scormCalls: ScormCall[] }).scormCalls);
const data = (page: Page): Promise<Record<string, string>> => page.evaluate(() => ({ ...(window as unknown as { scormData: Record<string, string> }).scormData }));
async function course(page: Page): Promise<Frame> {
  for (let i = 0; i < 100; i++) {
    const f = page.frames().find((x) => x.url().endsWith('/index.html'));
    if (f && (await f.evaluate(() => Boolean((window as unknown as { cuePlayer?: unknown }).cuePlayer)).catch(() => false))) return f;
    await page.waitForTimeout(100);
  }
  throw new Error('course did not load');
}
const play = (f: Frame, rate: number) => f.evaluate(async (r) => { const v = document.getElementById('cue-video') as HTMLVideoElement; v.muted = true; v.playbackRate = r; await v.play(); }, rate);
const watched = (f: Frame) => f.evaluate(() => (window as unknown as { cuePlayer: { watchedPercent(): number } }).cuePlayer.watchedPercent());
const unload = (page: Page) => page.evaluate(() => document.getElementById('sco')?.remove());
async function until(fn: () => Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 150)); }
  return false;
}

async function playThrough12(browser: Browser, base: string): Promise<void> {
  const page = await browser.newPage();
  await page.goto(`${base}/lms/scorm12/fresh`);
  const f = await course(page);
  t('1.2: hostile title is text', (await f.locator('#cue-title').textContent()) === TITLE && (await f.locator('img').count()) === 0);
  t('1.2: chapters are buttons', (await f.locator('#cue-chapters button').count()) === 2);
  t('1.2: captions are the default track', await f.evaluate(() => (document.querySelector('track') as HTMLTrackElement | null)?.default === true));
  let earliest = 100;
  await play(f, 4);
  const done = await until(async () => {
    const d = await data(page);
    if (d['cmi.core.lesson_status'] !== 'completed') return false;
    earliest = await watched(f);
    return true;
  }, 30_000);
  t('1.2: completed reported after playing', done);
  t(`1.2: completed only once 90% was watched (${earliest}%)`, earliest >= 90);
  const c = await calls(page);
  const sets = acceptedSets(c);
  t('1.2: LMSInitialize is the first call', c[0]?.fn === 'LMSInitialize' && c[0].args[0] === '');
  const statuses = sets.filter(([k]) => k === 'cmi.core.lesson_status').map(([, v]) => v);
  t('1.2: incomplete then completed', statuses[0] === 'incomplete' && statuses.includes('completed') && statuses.indexOf('completed') > 0);
  t('1.2: progress saved in suspend_data and lesson_location', sets.some(([k, v]) => k === 'cmi.suspend_data' && v.startsWith('v1:')) && sets.some(([k]) => k === 'cmi.core.lesson_location'));
  await f.locator('#cue-chapters button').nth(1).click();
  t('1.2: a chapter button seeks', await until(async () => (await f.evaluate(() => (document.getElementById('cue-video') as HTMLVideoElement).currentTime)) >= 6, 5000));
  await unload(page);
  const after = await calls(page);
  t('1.2: LMSFinish once on unload', after.filter((x) => x.fn === 'LMSFinish').length === 1 && after[after.length - 1].fn === 'LMSFinish');
  const end = acceptedSets(after);
  t('1.2: session time and a normal exit', end.some(([k]) => k === 'cmi.core.session_time') && end.some(([k, v]) => k === 'cmi.core.exit' && v === ''));
  t('1.2: the runtime refused no call', refusedCalls(after).length === 0);
  await page.close();
}

async function skipAhead12(browser: Browser, base: string, seeds: Map<string, Record<string, string>>): Promise<void> {
  const page = await browser.newPage();
  await page.goto(`${base}/lms/scorm12/fresh`);
  const f = await course(page);
  await play(f, 2);
  await page.waitForTimeout(1500);
  await f.evaluate(() => { const v = document.getElementById('cue-video') as HTMLVideoElement; v.currentTime = v.duration * 0.95; });
  const ended = await until(() => f.evaluate(() => (document.getElementById('cue-video') as HTMLVideoElement).ended), 15_000);
  const pct = await watched(f);
  t(`1.2: seeking to the end does not complete it (${pct}% watched)`, ended && pct < 90 && (await data(page))['cmi.core.lesson_status'] === 'incomplete');
  await unload(page);
  const d = await data(page);
  t('1.2: left unfinished, exit is suspend', acceptedSets(await calls(page)).some(([k, v]) => k === 'cmi.core.exit' && v === 'suspend'));
  seeds.set('resume', { 'cmi.suspend_data': d['cmi.suspend_data'], 'cmi.core.lesson_location': '5', 'cmi.core.lesson_status': 'incomplete', 'cmi.core.entry': 'resume' });
  await page.close();
  const again = await browser.newPage();
  await again.goto(`${base}/lms/scorm12/resume`);
  const g = await course(again);
  const back = await until(async () => (await g.evaluate(() => (document.getElementById('cue-video') as HTMLVideoElement).currentTime)) >= 4.9, 5000);
  t(`1.2: reopened at the saved place with the same progress (${await watched(g)}%)`, back && (await watched(g)) === pct);
  await again.close();
}

async function quiz2004(browser: Browser, base: string): Promise<void> {
  const page = await browser.newPage();
  await page.goto(`${base}/lms/scorm2004/fresh`);
  const f = await course(page);
  t('2004: no quiz before completion', await f.locator('#cue-quiz-open').isHidden());
  await play(f, 4);
  t('2004: completion_status completed', await until(async () => (await data(page))['cmi.completion_status'] === 'completed', 30_000));
  const d = await data(page);
  t(`2004: progress_measure at least 0.9 (${d['cmi.progress_measure']})`, Number(d['cmi.progress_measure']) >= 0.9);
  await f.locator('#cue-quiz-open').click();
  await f.getByLabel('B').check();
  await f.getByRole('button', { name: 'Check answers' }).click();
  t('2004: quiz says passed', await until(async () => (await data(page))['cmi.success_status'] === 'passed', 5000));
  const q = await data(page);
  t('2004: score scaled 1, raw 100', q['cmi.score.scaled'] === '1.00' && q['cmi.score.raw'] === '100');
  await unload(page);
  const c = await calls(page);
  t('2004: Initialize first, Terminate last', c[0]?.fn === 'Initialize' && c[c.length - 1].fn === 'Terminate');
  t('2004: ISO session time, normal exit', acceptedSets(c).some(([k]) => k === 'cmi.session_time') && acceptedSets(c).some(([k, v]) => k === 'cmi.exit' && v === 'normal'));
  t('2004: the runtime refused no call', refusedCalls(c).length === 0);
  await page.close();
}

async function noLms(browser: Browser, base: string): Promise<void> {
  const page = await browser.newPage();
  await page.goto(`${base}/pkg/scorm12/index.html`);
  t('no LMS: plays and says progress is not saved', ((await page.locator('#cue-status').textContent()) ?? '').includes('Not connected to an LMS'));
  await page.close();
}

async function launch(): Promise<{ browser: Browser; h264: boolean }> {
  try { return { browser: await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] }), h264: true }; } catch {
    return { browser: await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] }), h264: false };
  }
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cue-lms-run-'));
  const { browser, h264 } = await launch();
  process.stdout.write(`(browser: ${h264 ? 'Chrome, H.264 video' : 'Chromium, VP9 video'})\n`);
  const seeds = new Map<string, Record<string, string>>();
  let server: http.Server | null = null;
  try {
    const video = await makeVideo(root, h264);
    t('test video made', (await stat(video)).size > 0);
    await buildAndUnpack('scorm12', false, video, root);
    await buildAndUnpack('scorm2004', true, video, root);
    server = await serve(root, seeds);
    const addr = server.address();
    const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    await playThrough12(browser, base);
    await skipAhead12(browser, base, seeds);
    await quiz2004(browser, base);
    await noLms(browser, base);
  } finally {
    await browser.close();
    server?.close();
    await rm(root, { recursive: true, force: true });
  }
}

main().then(() => {
  if (failed) { process.stdout.write(`\n${failed} failed\n`); process.exit(1); }
  process.stdout.write('\nall SCORM runtime checks passed\n');
}).catch((e: Error) => { process.stdout.write(`FAIL ${e.message}\n`); process.exit(1); });
