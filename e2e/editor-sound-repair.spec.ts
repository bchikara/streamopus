import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved, seek } from './support/editor';
import { decodeLeft } from './support/sounds';

/**
 * Sound repair per person (People panel > Repair, lib/edit/voiceRepair.ts) and the clean-up strength
 * slider (Sound panel), on a real take: synthetic speech (macOS `say`, sentences full of S sounds)
 * in an echoey room (aecho taps decaying over half a second) with mouth clicks (6-sample impulses
 * every 0.7 s) and a little fan noise, added through the Library. In the editor: clean-up is turned
 * on and its strength moved from 40% to 60% (the browser asks for `?v=clean-a60`); then De-ess,
 * Reduce room echo and Remove mouth clicks are turned on for the person (the clicks row says it is
 * heard in export only). The preview's speech bus is measured before and after the repair (less
 * energy above 5 kHz, a quieter floor between words), and two MP3 exports (before and after) are
 * measured the same way plus a click count. Everything goes into a new show deleted at the end.
 * Modelled on editor-clean-sound.spec.ts.
 */

const SHOW = `E2E repair ${Date.now()}`;
const RENDER_MS = 480_000;
const TEXT = 'She sells sea shells by the seashore, [[slnc 900]] and the shells she sells are surely seashells. [[slnc 1200]] Six sleek swans swam swiftly southwards. [[slnc 1000]] Simply say so, Sam. [[slnc 1200]] So, this is the season of sunshine.';
const TAPS = [23, 41, 59, 83, 107, 131, 163, 197, 239, 281, 331, 389, 449];

function makeFixture(): string {
  const aiff = test.info().outputPath('voice.aiff');
  const out = test.info().outputPath('echoey clicky interview.flac');
  execFileSync('say', ['-v', 'Samantha', '-r', '170', '-o', aiff, TEXT]);
  const echo = `aecho=1:0.6:${TAPS.join('|')}:${TAPS.map((d) => Math.exp((-6.9 * d) / 500).toFixed(3)).join('|')}`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', aiff, '-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.003:seed=5:r=48000', '-f', 'lavfi', '-i',
    "aevalsrc='0.1*lt(mod(t+0.3\\,0.7)\\,0.000125)':s=48000",
    '-filter_complex', `[0]aresample=48000,volume=-4dB,${echo},apad=pad_dur=1[v];[v][1][2]amix=inputs=3:normalize=0:duration=first`, '-ac', '1', '-c:a', 'flac', out]);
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

/** Energy above 5 kHz against all of it, dB (a second order high-pass, twice). */
function highShare(x: Float32Array, rate = 48000): number {
  const w0 = (2 * Math.PI * 5000) / rate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b = [(1 + cos) / 2 / a0, -(1 + cos) / a0, (1 + cos) / 2 / a0];
  const a = [(-2 * cos) / a0, (1 - alpha) / a0];
  let y = Float64Array.from(x);
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float64Array(y.length);
    let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
    for (let i = 0; i < y.length; i++) { const v = y[i]; const h = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2; x2 = x1; x1 = v; y2 = y1; y1 = h; o[i] = h; }
    y = o;
  }
  let hi = 0; let all = 0;
  for (let i = 0; i < x.length; i++) { hi += y[i] * y[i]; all += x[i] * x[i]; }
  return 10 * Math.log10(hi / (all + 1e-20) + 1e-20);
}
/** 1 ms windows whose peak is over 6 times the RMS of the 30 ms around them: clicks. */
function clickCount(x: Float32Array, rate = 48000): number {
  const w = Math.round(rate / 1000);
  let n = 0;
  for (let i = 15 * w; i + 16 * w <= x.length; i += w) {
    let peak = 0;
    for (let k = i; k < i + w; k++) peak = Math.max(peak, Math.abs(x[k]));
    let s = 0;
    for (let k = i - 15 * w; k < i + 16 * w; k++) s += x[k] * x[k];
    if (peak > 6 * Math.sqrt(s / (31 * w)) && peak > 0.01) n++;
  }
  return n;
}

/** Records the preview's speech bus while it plays `sec` seconds from the start; answers the samples and their rate. */
async function hearPreview(page: Page, sec: number): Promise<{ x: Float32Array; rate: number }> {
  await page.evaluate(async () => {
    type Taps = { ctx: AudioContext; speech: GainNode; ready: Promise<boolean> };
    const w = window as unknown as { __cuePlayer: { taps(): Taps }; __cueRepair?: { node: AudioWorkletNode; parts: Float32Array[] } };
    const taps = w.__cuePlayer.taps();
    await taps.ready;
    const code = "class R extends AudioWorkletProcessor{constructor(){super();this.on=true;this.port.onmessage=()=>{this.on=false}}process(i){if(!this.on)return false;const a=i[0][0];this.port.postMessage(a?a.slice():new Float32Array(128));return true}}registerProcessor('cue-repair-rec',R);";
    await taps.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
    const node = new AudioWorkletNode(taps.ctx, 'cue-repair-rec', { numberOfInputs: 1, numberOfOutputs: 1 });
    const rec = { node, parts: [] as Float32Array[] };
    node.port.onmessage = (e: MessageEvent<Float32Array>) => { rec.parts.push(e.data); };
    taps.speech.connect(node);
    const mute = taps.ctx.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(taps.ctx.destination);
    w.__cueRepair = rec;
  });
  await seek(page, 0);
  await page.evaluate(() => (window as unknown as { __cuePlayer: { play(): void } }).__cuePlayer.play());
  await page.waitForTimeout(sec * 1000);
  const got = await page.evaluate(() => {
    const w = window as unknown as { __cuePlayer: { pause(): void; taps(): { ctx: AudioContext; speech: GainNode } }; __cueRepair: { node: AudioWorkletNode; parts: Float32Array[] } };
    w.__cuePlayer.pause();
    w.__cueRepair.node.port.postMessage('stop');
    w.__cuePlayer.taps().speech.disconnect(w.__cueRepair.node);
    const all: number[] = [];
    for (const p of w.__cueRepair.parts) for (const v of p) all.push(v);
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

test('sound repair: clean-up strength, de-ess, room echo and mouth clicks per person, heard and exported', async ({ page }) => {
  test.skip(spawnSync('which', ['say']).status !== 0, 'needs macOS say for real speech');
  test.setTimeout(1_500_000);
  const fixture = makeFixture();
  const original = decodeLeft(fixture);
  await signIn(page);
  let showId = '';
  try {
    const added = await addFile(page, fixture);
    showId = added.showId;
    let made = await api(page, 'POST', '/api/edits', { recordingId: added.takeId, name: 'E2E repair' });
    await expect.poll(async () => {
      if (made.status !== 201) made = await api(page, 'POST', '/api/edits', { recordingId: added.takeId, name: 'E2E repair' });
      return made.status;
    }, { timeout: 300_000, intervals: [3000] }).toBe(201);
    const editId = made.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await page.waitForTimeout(2000);

    // Clean-up on, then its strength from 40% to 60% (two steps of ten, applied on release).
    await page.getByRole('tab', { name: 'Sound' }).click();
    const card = page.getByTestId('clean-sound');
    await card.getByRole('switch', { name: 'Studio sound' }).click();
    // This spec measures noise removal on its own (Studio sound is e2e/editor-studio-sound.spec.ts).
    await card.getByRole('radio', { name: 'Noise only' }).click();
    await saved(page);
    const strength = card.getByTestId('clean-sound-strength');
    await expect(strength).toHaveValue('40');
    const a60 = page.waitForRequest((r) => /\/api\/stream\/track\/[a-f0-9]+\?v=clean-a60/.test(r.url()), { timeout: 240_000 });
    await strength.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await strength.blur();
    await expect(card).toContainText('60%');
    await saved(page);
    await expect(page.getByTestId('clean-sound-status')).toHaveText('Playing the cleaned voice.', { timeout: 240_000 });
    expect((await (await a60).response())?.status() ?? 500).toBeLessThan(300);
    type Doc = { audio: { enhanceAmount?: number; enhanceLevel?: string }; people: Record<string, { voice?: Record<string, number> }> };
    let doc = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc as unknown as Doc;
    expect(doc.audio.enhanceAmount).toBe(60);
    expect(doc.audio.enhanceLevel).toBeUndefined();

    const before = await hearPreview(page, 9);
    const mp3Before = await exportAndFetch(page, editId, { kind: 'audio', audioFormat: 'mp3' }, 'before.mp3');

    // The person's Repair row: all three tools on.
    await page.getByRole('tab', { name: 'People' }).click();
    const repair = page.getByTestId('edit-person-repair').first();
    await expect(repair.getByTestId('edit-repair-summary')).toHaveText('Clean-up 60%');
    await repair.getByTestId('edit-repair-toggle').click();
    await expect(repair.getByTestId('edit-repair-clean')).toContainText('Same as everyone');
    for (const tool of ['deess', 'dereverb', 'declick']) {
      await repair.getByTestId(`edit-repair-${tool}-switch`).click();
      await expect(repair.getByTestId(`edit-repair-${tool}-switch`)).toHaveAttribute('aria-pressed', 'true');
      await saved(page);
    }
    await expect(repair.getByTestId('edit-repair-export-only')).toContainText('Heard in export');
    // Echo reduction up to 80 with the keyboard (one undo step on release).
    const echo = repair.getByTestId('edit-repair-dereverb-amount');
    await echo.focus();
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowRight');
    await echo.blur();
    await saved(page);
    await expect(repair.getByTestId('edit-repair-summary')).toHaveText('Clean-up 60% · De-ess 40% · Reduce room echo 80% · Remove mouth clicks 40%');
    await page.screenshot({ path: test.info().outputPath('repair.png') });
    doc = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc as unknown as Doc;
    const voice = Object.values(doc.people).find((p) => p.voice)?.voice ?? {};
    expect(voice).toMatchObject({ deess: 40, dereverb: 80, declick: 40 });

    const after = await hearPreview(page, 9);
    const mp3After = await exportAndFetch(page, editId, { kind: 'audio', audioFormat: 'mp3' }, 'after.mp3');
    const xb = decodeLeft(mp3Before.files[0]);
    const xa = decodeLeft(mp3After.files[0]);
    note('preview', `above 5 kHz ${highShare(before.x, before.rate).toFixed(1)} -> ${highShare(after.x, after.rate).toFixed(1)} dB; speech over floor ${speechOverFloor(before.x, before.rate).toFixed(1)} -> ${speechOverFloor(after.x, after.rate).toFixed(1)} dB`);
    note('export', `above 5 kHz ${highShare(xb).toFixed(1)} -> ${highShare(xa).toFixed(1)} dB; speech over floor ${speechOverFloor(xb).toFixed(1)} -> ${speechOverFloor(xa).toFixed(1)} dB; clicks ${clickCount(original)} in the file, ${clickCount(xb)} -> ${clickCount(xa)}`);
    expect(highShare(after.x, after.rate)).toBeLessThan(highShare(before.x, before.rate) - 1);
    expect(speechOverFloor(after.x, after.rate)).toBeGreaterThan(speechOverFloor(before.x, before.rate) + 2);
    expect(highShare(xa)).toBeLessThan(highShare(xb) - 1);
    expect(speechOverFloor(xa)).toBeGreaterThan(speechOverFloor(xb) + 2);
    expect(clickCount(xa)).toBeLessThanOrEqual(clickCount(xb));
    for (const e of await exportsOf(page, editId)) await api(page, 'DELETE', `/api/exports/${e.id}`);
  } finally {
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
