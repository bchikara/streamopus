import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved, seek } from './support/editor';
import { decodeLeft } from './support/sounds';

/**
 * Sound clean-up (backend services/cleanSound/, editor Sound panel) on a real
 * take: a noisy speech file (macOS `say`, a fan-like pink noise and mains hum
 * added at known levels) is added through the Library. In the editor, clean-up
 * is turned on; the server prepares the cleaned copy in the background (the
 * panel says so), the preview switches to it (the browser asks for
 * `?v=clean-light`), and what the preview plays is measured from its speech
 * bus: the noise under the speech is lower than with clean-up off. Then an
 * MP3 export and a separate-tracks export are made and measured: noise much
 * lower than the original, the MP3 at -16 LUFS under -1 dBTP, and `skipped`
 * no longer lists sound clean-up. Everything goes into a new show that is
 * deleted at the end (with the cleaned copies).
 */

const SHOW = `E2E clean ${Date.now()}`;
const RENDER_MS = 480_000;
const TEXT = 'Welcome back to the show. [[slnc 1200]] Today we are talking about how small teams ship software without burning out. [[slnc 1500]] My guest has run engineering at three startups, and she has strong opinions about meetings. [[slnc 1200]] Before we start, thank you to everyone who sent questions last week. [[slnc 1400]] Let us get into it.';

function makeNoisySpeech(): string {
  const aiff = test.info().outputPath('voice.aiff');
  const out = test.info().outputPath('noisy interview.flac');
  execFileSync('say', ['-v', 'Samantha', '-r', '175', '-o', aiff, TEXT]);
  // Speech near a home mic's level, a fan (pink noise, band-limited) at about -48 dBFS and 60 Hz hum with harmonics at about -52 dBFS.
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', aiff, '-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.012:seed=5:r=48000', '-f', 'lavfi', '-i',
    "aevalsrc='0.0035*(sin(2*PI*60*t)+0.5*sin(2*PI*120*t)+0.35*sin(2*PI*180*t))':s=48000",
    '-filter_complex', '[0]aresample=48000,volume=-6dB,apad=pad_dur=1[v];[1]highpass=f=60,lowpass=f=3500[n];[v][n][2]amix=inputs=3:normalize=0:duration=first', '-ac', '1', '-c:a', 'flac', out]);
  fs.rmSync(aiff, { force: true });
  return out;
}

/** Level of each 50 ms frame, dB. */
function framesDb(x: Float32Array, rate = 48000): number[] {
  const w = Math.round(rate / 20);
  const out: number[] = [];
  for (let i = 0; i + w <= x.length; i += w) { let s = 0; for (let k = i; k < i + w; k++) s += x[k] * x[k]; out.push(10 * Math.log10(s / w + 1e-20)); }
  return out;
}
const pct = (v: number[], p: number) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
/** Speech level (90th percentile of frames) over the noise floor in the pauses (10th percentile), dB: higher is cleaner. */
const speechOverFloor = (x: Float32Array, rate = 48000) => { const f = framesDb(x, rate).filter((d) => d > -100); return pct(f, 0.9) - pct(f, 0.1); };

function loudness(file: string): { lufs: number; peak: number } {
  const err = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const sum = err.slice(err.lastIndexOf('Summary:'));
  return { lufs: Number(/I:\s+(-?[\d.]+) LUFS/.exec(sum)?.[1]), peak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(sum)?.[1]) };
}

/** Records the preview's speech bus while it plays `sec` seconds from the start; answers the samples and their rate. */
async function hearPreview(page: Page, sec: number): Promise<{ x: Float32Array; rate: number }> {
  await page.evaluate(async () => {
    type Taps = { ctx: AudioContext; speech: GainNode; ready: Promise<boolean> };
    const w = window as unknown as { __cuePlayer: { taps(): Taps }; __cueClean?: { node: AudioWorkletNode; parts: Float32Array[] } };
    const taps = w.__cuePlayer.taps();
    await taps.ready;
    const code = "class R extends AudioWorkletProcessor{constructor(){super();this.on=true;this.port.onmessage=()=>{this.on=false}}process(i){if(!this.on)return false;const a=i[0][0];this.port.postMessage(a?a.slice():new Float32Array(128));return true}}registerProcessor('cue-clean-rec',R);";
    await taps.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
    const node = new AudioWorkletNode(taps.ctx, 'cue-clean-rec', { numberOfInputs: 1, numberOfOutputs: 1 });
    const rec = { node, parts: [] as Float32Array[] };
    node.port.onmessage = (e: MessageEvent<Float32Array>) => { rec.parts.push(e.data); };
    taps.speech.connect(node);
    const mute = taps.ctx.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(taps.ctx.destination);
    w.__cueClean = rec;
  });
  await seek(page, 0);
  await page.evaluate(() => (window as unknown as { __cuePlayer: { play(): void } }).__cuePlayer.play());
  await page.waitForTimeout(sec * 1000);
  const got = await page.evaluate(() => {
    const w = window as unknown as { __cuePlayer: { pause(): void; taps(): { ctx: AudioContext; speech: GainNode } }; __cueClean: { node: AudioWorkletNode; parts: Float32Array[] } };
    w.__cuePlayer.pause();
    w.__cueClean.node.port.postMessage('stop');
    w.__cuePlayer.taps().speech.disconnect(w.__cueClean.node);
    const all: number[] = [];
    for (const p of w.__cueClean.parts) for (const v of p) all.push(v);
    return { all, rate: w.__cuePlayer.taps().ctx.sampleRate };
  });
  // Only the stretch that was really playing (the first moments can be the clock waiting for the file).
  const x = Float32Array.from(got.all);
  let first = 0;
  while (first < x.length && Math.abs(x[first]) < 1e-5) first++;
  return { x: x.subarray(first), rate: got.rate };
}

/** Measurements: kept with the test and printed, so a run shows its numbers. */
const note = (type: string, description: string) => { test.info().annotations.push({ type, description }); process.stdout.write(`  ${type}: ${description}\n`); };

interface ExportRow { id: string; status: string; kind: string; skipped?: string[]; loudness?: { integrated: number; truePeak: number } }
const exportsOf = async (page: Page, editId: string): Promise<ExportRow[]> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: ExportRow[] }).exports;

async function addFile(page: Page, file: string): Promise<{ key: string; takeId: string; showId: string }> {
  await page.goto('/dashboard/library');
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add recordings' });
  await dialog.getByLabel('Show').selectOption({ label: 'New show…' });
  await dialog.getByLabel('Name of the new show').fill(SHOW);
  await dialog.locator('input[type=file]').setInputFiles([file]);
  await dialog.getByRole('button', { name: /^Add 1 file/ }).click();
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 180_000 });
  await dialog.getByRole('button', { name: 'Done' }).click();
  type Item = { key: string; showId: string; showName: string; takes: Array<{ id: string }> };
  let item: Item | undefined;
  await expect.poll(async () => {
    item = (((await api(page, 'GET', '/api/library')).body as unknown as { items?: Item[] }).items ?? []).find((i) => i.showName === SHOW);
    return Boolean(item?.takes?.[0]?.id);
  }, { timeout: 120_000 }).toBe(true);
  return { key: item!.key, takeId: item!.takes[0].id, showId: item!.showId };
}

async function exportAndFetch(page: Page, editId: string, body: Record<string, unknown>, name: string): Promise<{ row: ExportRow; files: string[] }> {
  const started = await api(page, 'POST', `/api/edits/${editId}/exports`, body);
  expect(started.status).toBe(202);
  const id = (started.body as unknown as { export: { id: string } }).export.id;
  let row: ExportRow | undefined;
  await expect.poll(async () => { row = (await exportsOf(page, editId)).find((e) => e.id === id); return row?.status; }, { timeout: RENDER_MS, intervals: [3000] }).toBe('ready');
  const files: string[] = [];
  const links = ((await api(page, 'GET', `/api/exports/${id}/download`)).body as unknown as { files: Array<{ url: string }> }).files;
  for (const [i, link] of links.entries()) {
    const to = test.info().outputPath(`${name}-${i}`);
    const res = await page.request.get(link.url);
    expect(res.ok()).toBe(true);
    fs.writeFileSync(to, await res.body());
    files.push(to);
  }
  return { row: row!, files };
}

test('sound clean-up: prepared in the background, heard in the preview, applied to exports', async ({ page }) => {
  test.skip(spawnSync('which', ['say']).status !== 0, 'needs macOS say for real speech');
  test.setTimeout(1_200_000);
  const fixture = makeNoisySpeech();
  const before = speechOverFloor(decodeLeft(fixture));
  await signIn(page);
  let showId = '';
  try {
    const added = await addFile(page, fixture);
    showId = added.showId;
    // The added file is prepared for editing first (409 until then).
    let made = await api(page, 'POST', '/api/edits', { recordingId: added.takeId, name: 'E2E clean' });
    await expect.poll(async () => {
      if (made.status !== 201) made = await api(page, 'POST', '/api/edits', { recordingId: added.takeId, name: 'E2E clean' });
      return made.status;
    }, { timeout: 300_000, intervals: [3000] }).toBe(201);
    const editId = made.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await page.waitForTimeout(2000);

    // The preview as recorded.
    const raw = await hearPreview(page, 9);
    const rawRatio = speechOverFloor(raw.x, raw.rate);

    // Turn clean-up on: the panel says it is preparing, then playing the cleaned voice; the preview asks for the copy.
    await page.getByRole('tab', { name: 'Sound' }).click();
    const card = page.getByTestId('clean-sound');
    await expect(card).toHaveAttribute('data-on', 'false');
    const cleanRequest = page.waitForRequest((r) => /\/api\/stream\/track\/[a-f0-9]+\?v=clean-light/.test(r.url()), { timeout: 240_000 });
    await card.getByRole('switch', { name: 'Studio sound' }).click();
    // This spec measures noise removal on its own (Studio sound is e2e/editor-studio-sound.spec.ts).
    await card.getByRole('radio', { name: 'Noise only' }).click();
    await saved(page);
    const status = page.getByTestId('clean-sound-status');
    await expect(status).toContainText(/Preparing clean sound|Playing the cleaned voice/, { timeout: 30_000 });
    await page.screenshot({ path: test.info().outputPath('preparing.png') });
    await expect(status).toHaveText('Playing the cleaned voice.', { timeout: 240_000 });
    await page.screenshot({ path: test.info().outputPath('ready.png') });
    const req = await cleanRequest;
    expect((await req.response())?.status() ?? 0).toBeLessThan(300);
    await page.waitForTimeout(2000);

    const cleaned = await hearPreview(page, 9);
    const cleanRatio = speechOverFloor(cleaned.x, cleaned.rate);
    note('preview', `speech over noise floor: original file ${before.toFixed(1)} dB, preview off ${rawRatio.toFixed(1)} dB, preview on ${cleanRatio.toFixed(1)} dB`);
    expect(cleanRatio - rawRatio).toBeGreaterThan(8);

    // Exports: an MP3 at -16 LUFS, and separate tracks; both cleaned, neither lists clean-up as skipped.
    const doc = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc as unknown as { audio: { enhance?: boolean; loudness: string } };
    expect(doc.audio.enhance).toBe(true);
    const mp3 = await exportAndFetch(page, editId, { kind: 'audio', audioFormat: 'mp3' }, 'clean.mp3');
    expect(mp3.row.skipped ?? []).not.toContain('enhance');
    const l = loudness(mp3.files[0]);
    const mixRatio = speechOverFloor(decodeLeft(mp3.files[0]));
    const tracks = await exportAndFetch(page, editId, { kind: 'tracks' }, 'clean-track.wav');
    expect(tracks.row.skipped ?? []).toEqual([]);
    const trackRatio = speechOverFloor(decodeLeft(tracks.files[0]));
    note('export', `MP3 ${l.lufs} LUFS, true peak ${l.peak} dBTP, speech over floor ${mixRatio.toFixed(1)} dB (original ${before.toFixed(1)}); separate track ${trackRatio.toFixed(1)} dB`);
    expect(Math.abs(l.lufs + 16)).toBeLessThanOrEqual(0.6);
    expect(l.peak).toBeLessThanOrEqual(-0.9);
    expect(mixRatio - before).toBeGreaterThan(8);
    expect(trackRatio - before).toBeGreaterThan(8);
    // The sheet says nothing is left out for any kind.
    await page.getByTestId('export-open').click();
    await expect(page.getByTestId('export-skipped')).toHaveCount(0);
    for (const e of await exportsOf(page, editId)) await api(page, 'DELETE', `/api/exports/${e.id}`);
  } finally {
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
