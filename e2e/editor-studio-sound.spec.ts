import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved, seek } from './support/editor';
import { decodeLeft } from './support/sounds';

/**
 * Studio sound (backend services/cleanSound/studio.ts, editor Sound panel) on a
 * real take: a noisy speech file (macOS `say`, fan-like pink noise and mains hum
 * at known levels) is added through the Library. In the editor, Studio sound is
 * turned on with one click: it starts in Studio sound mode at 60%, the server
 * prepares the copy in the background (the panel says so), the preview switches
 * to it (the browser asks for `?v=clean-s60`) and is measured from its speech
 * bus. The A/B compare ("Hear: Original") plays the recording as it was without
 * changing the edit, and back. Exports: an MP3 at -16 LUFS under -1 dBTP with
 * the noise much lower than the original, and separate tracks with it applied.
 * Strength 0 is the recording as it was: no copy is asked for and the export
 * keeps the original's noise floor. Everything goes into a new show that is
 * deleted at the end (with the copies).
 */

const SHOW = `E2E studio ${Date.now()}`;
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

test('studio sound: one click, A/B compare, strength, applied to exports', async ({ page }) => {
  test.skip(spawnSync('which', ['say']).status !== 0, 'needs macOS say for real speech');
  test.setTimeout(1_500_000);
  const fixture = makeNoisySpeech();
  const before = speechOverFloor(decodeLeft(fixture));
  await signIn(page);
  let showId = '';
  try {
    const added = await addFile(page, fixture);
    showId = added.showId;
    let made = await api(page, 'POST', '/api/edits', { recordingId: added.takeId, name: 'E2E studio' });
    await expect.poll(async () => {
      if (made.status !== 201) made = await api(page, 'POST', '/api/edits', { recordingId: added.takeId, name: 'E2E studio' });
      return made.status;
    }, { timeout: 300_000, intervals: [3000] }).toBe(201);
    const editId = made.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await page.waitForTimeout(2000);
    const raw = await hearPreview(page, 9);
    const rawRatio = speechOverFloor(raw.x, raw.rate);

    // One click: Studio sound mode at 60%, prepared in the background, then heard in the preview.
    await page.getByRole('tab', { name: 'Sound' }).click();
    const card = page.getByTestId('clean-sound');
    await expect(card).toHaveAttribute('data-on', 'false');
    const studioRequest = page.waitForRequest((r) => /\/api\/stream\/track\/[a-f0-9]+\?v=clean-s60/.test(r.url()), { timeout: 300_000 });
    await card.getByRole('switch', { name: 'Studio sound' }).click();
    await saved(page);
    await expect(card).toHaveAttribute('data-mode', 'studio');
    await expect(card.getByRole('radio', { name: 'Studio sound' })).toHaveAttribute('aria-checked', 'true');
    await expect(card.getByTestId('clean-sound-strength')).toHaveValue('60');
    const status = page.getByTestId('clean-sound-status');
    await expect(status).toContainText(/Preparing studio sound|Playing the voice with studio sound/, { timeout: 30_000 });
    await page.screenshot({ path: test.info().outputPath('preparing.png') });
    await expect(status).toHaveText('Playing the voice with studio sound.', { timeout: 300_000 });
    await page.screenshot({ path: test.info().outputPath('ready.png') });
    expect((await (await studioRequest).response())?.status() ?? 0).toBeLessThan(300);
    await page.waitForTimeout(2000);
    const processed = await hearPreview(page, 9);
    const processedRatio = speechOverFloor(processed.x, processed.rate);

    // A/B: Original plays the recording as it was; the edit is not changed.
    const compare = card.getByTestId('clean-sound-compare');
    await compare.getByRole('button', { name: 'Original' }).click();
    await expect(compare.getByRole('button', { name: 'Original' })).toHaveAttribute('aria-pressed', 'true');
    await expect(status).toHaveText('Playing the original sound for comparison.');
    await page.waitForTimeout(2000);
    const compared = await hearPreview(page, 9);
    const comparedRatio = speechOverFloor(compared.x, compared.rate);
    await compare.getByRole('button', { name: 'Processed' }).click();
    await expect(status).toHaveText('Playing the voice with studio sound.');
    note('preview', `speech over noise floor: file ${before.toFixed(1)} dB, preview off ${rawRatio.toFixed(1)}, studio ${processedRatio.toFixed(1)}, compare-original ${comparedRatio.toFixed(1)}`);
    expect(processedRatio - rawRatio).toBeGreaterThan(8);
    expect(Math.abs(comparedRatio - rawRatio)).toBeLessThan(3);
    type Doc = { audio: { enhance?: boolean; enhanceMode?: string; enhanceAmount?: number } };
    let doc = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc as unknown as Doc;
    expect(doc.audio.enhance).toBe(true);
    expect(doc.audio.enhanceMode).toBe('studio');

    // Exports: the MP3 lands on -16 LUFS with the noise much lower; separate tracks carry it too.
    const mp3 = await exportAndFetch(page, editId, { kind: 'audio', audioFormat: 'mp3' }, 'studio.mp3');
    expect(mp3.row.skipped ?? []).not.toContain('enhance');
    const l = loudness(mp3.files[0]);
    const mixRatio = speechOverFloor(decodeLeft(mp3.files[0]));
    const tracks = await exportAndFetch(page, editId, { kind: 'tracks' }, 'studio-track.wav');
    expect(tracks.row.skipped ?? []).toEqual([]);
    const trackRatio = speechOverFloor(decodeLeft(tracks.files[0]));
    note('export', `MP3 ${l.lufs} LUFS, true peak ${l.peak} dBTP, speech over floor ${mixRatio.toFixed(1)} dB (original ${before.toFixed(1)}); separate track ${trackRatio.toFixed(1)} dB`);
    expect(Math.abs(l.lufs + 16)).toBeLessThanOrEqual(0.6);
    expect(l.peak).toBeLessThanOrEqual(-0.9);
    expect(mixRatio - before).toBeGreaterThan(8);
    expect(trackRatio - before).toBeGreaterThan(8);

    // Strength 0: the recording as it was. Nothing is prepared, and the export keeps the original's noise floor.
    const strength = card.getByTestId('clean-sound-strength');
    await strength.focus();
    await page.keyboard.press('Home');
    await strength.blur();
    await expect(card).toContainText('As recorded');
    await saved(page);
    doc = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc as unknown as Doc;
    expect(doc.audio.enhanceAmount).toBe(0);
    const zero = await exportAndFetch(page, editId, { kind: 'audio', audioFormat: 'mp3' }, 'zero.mp3');
    const zeroRatio = speechOverFloor(decodeLeft(zero.files[0]));
    note('strength 0', `speech over floor ${zeroRatio.toFixed(1)} dB (original ${before.toFixed(1)})`);
    expect(Math.abs(zeroRatio - before)).toBeLessThan(2);
    for (const e of await exportsOf(page, editId)) await api(page, 'DELETE', `/api/exports/${e.id}`);
  } finally {
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
