import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, dragBy, editorUp, playhead, removeEditsNamed, saved, seek, selectRange, timeToX, undo, findAudioTake } from './support/editor';
import { decodeLeft, pairOffsets, removeSoundsNamed, soundFixtures, startListening, stopListening, uploadSoundApi, windowsDb, type LibrarySound } from './support/sounds';

/**
 * Music and sound effects in the editor (components/tape/edit/sound,
 * timeline/SoundRows.tsx, lib/edit/player/soundBed.ts) on the test account's
 * audio-only take: upload through the Sound panel (a video renamed .mp3 is
 * refused), add at the playhead with the defaults (music 15%, lowered under
 * speech), move, trim and fade on the timeline, split, duplicate, delete,
 * loop to fill, mute, keep with a moment through a cut, intro and outro,
 * playback through the preview, undo and reload.
 *
 * The second test needs a take with speech and 14 kHz ticks on every whole
 * second of its sound (SOUND_TAKE=<recordingId>; the agent's seed script
 * makes one with macOS `say`): it measures the preview's sync of a click
 * track against the take across a cut, and the preview's ducked music level
 * against the exported one.
 * Everything made is named "E2E sound" and deleted at the end.
 */

const NAME = 'E2E sound';
// An audio-only take of the test account: CI's (E2E_AUDIO_TAKE, made by audio-only.spec), else the newest one in the database.
const TAKE = process.env.E2E_AUDIO_TAKE ?? findAudioTake();
type Sound = { id: string; src: string; name: string; at: number; start: number; end: number; volume: number; fadeIn?: number; fadeOut?: number; duck?: boolean; anchor?: number; unmuteTo?: number; kind?: string };
type Doc = { clips: Array<{ start: number; end: number }>; sounds: Sound[]; audio: { loudness: string } };

const docOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as Doc;
const blocks = (page: Page) => page.getByTestId('edit-sound-block');
const panel = (page: Page) => page.getByRole('tab', { name: 'Sound' });
const total = (page: Page) => page.evaluate(() => (window as unknown as { __cuePlayer: { length: number } }).__cuePlayer.length);
const near = (a: number, b: number, e = 0.06) => Math.abs(a - b) <= e;

async function open(page: Page, id: string): Promise<void> {
  await page.goto(`/dashboard/edit/${id}`);
  await editorUp(page);
  await panel(page).click();
}

async function libraryRow(page: Page, name: string) { return page.getByTestId('edit-library-sound').filter({ hasText: name }).first(); }

test('editor sounds: upload, add, move, trim, fade, split, loop, mute, keep with a moment, intro, outro, play, reload', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const fx = soundFixtures();
  await removeEditsNamed(page, TAKE, NAME);
  await removeSoundsNamed(page, 'E2E '); // also what a crashed earlier run left
  const made = await api(page, 'POST', '/api/edits', { recordingId: TAKE, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  try {
    await open(page, id);
    // Upload: two sounds through the panel; a video named .mp3 is refused by its content.
    const input = page.getByTestId('edit-sound-file');
    await input.setInputFiles([fx.music, fx.ding]);
    await expect(await libraryRow(page, 'E2E music')).toBeVisible({ timeout: 60_000 });
    await expect(await libraryRow(page, 'E2E ding')).toBeVisible({ timeout: 60_000 });
    await input.setInputFiles(fx.fakeMp3);
    await expect(page.getByTestId('edit-sound-problem')).toContainText('MP3, WAV, M4A, AAC or OGG', { timeout: 60_000 });

    // Add the music at 2 s: music defaults.
    await seek(page, 2);
    await page.getByTestId('edit-library-sound').filter({ hasText: 'E2E music' }).locator('xpath=..').getByTestId('edit-library-add').click();
    await expect(blocks(page)).toHaveCount(1);
    await saved(page);
    let doc = await docOf(page, id);
    const m = doc.sounds[0];
    expect(m.at).toBeCloseTo(2, 2);
    expect(m.volume).toBe(0.15);
    expect(m.duck).toBe(true);
    expect(m.kind).toBe('music');
    expect(await blocks(page).first().locator('svg path').count()).toBeGreaterThan(0);
    await page.screenshot({ path: test.info().outputPath('sound-added.png') });

    // Move by dragging the block right about 1 s (Ctrl held: no snapping).
    const len = await total(page);
    expect(near(m.end, Math.min(30, len - 2), 0.01)).toBe(true);
    const { pps } = await timeToX(page);
    const box = (await blocks(page).first().boundingBox())!;
    await dragBy(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 + 6 }, pps, 0, ['Control']);
    await saved(page);
    doc = await docOf(page, id);
    expect(near(doc.sounds[0].at, 3, 0.15)).toBe(true);

    // Trim the start in by about 1 s with the pointer (the rest stays put), the end back 2 s with the keyboard, then pull the fade-in handle out.
    const b2 = (await blocks(page).first().boundingBox())!;
    const moved = doc.sounds[0];
    await dragBy(page, { x: b2.x + 3, y: b2.y + b2.height / 2 + 6 }, pps, 0, ['Control']);
    await saved(page);
    doc = await docOf(page, id);
    expect(near(doc.sounds[0].start, 1, 0.15) && near(doc.sounds[0].at, moved.at + doc.sounds[0].start, 0.01) && doc.sounds[0].end === moved.end).toBe(true);
    await blocks(page).first().locator('[data-edge="end"]').focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await saved(page);
    doc = await docOf(page, id);
    expect(near(doc.sounds[0].end, moved.end - 2, 0.01)).toBe(true);
    const handle = blocks(page).first().locator('[data-fade="fadeIn"]');
    const hb = (await handle.boundingBox())!;
    await dragBy(page, { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 }, pps, 0);
    await saved(page);
    doc = await docOf(page, id);
    expect(doc.sounds[0].fadeIn!).toBeGreaterThan(1.6);
    // Numeric fade out.
    await page.getByTestId('edit-sound-fadeout').fill('3');
    await page.getByTestId('edit-sound-fadeout').press('Enter');
    await saved(page);
    expect((await docOf(page, id)).sounds[0].fadeOut).toBe(3);
    await page.getByTestId('edit-sound-inspector').scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('sound-settings.png') });

    // Mute and unmute keep the volume; ducking switches off and on.
    await page.getByRole('button', { name: /^Mute E2E music/ }).click();
    await saved(page);
    doc = await docOf(page, id);
    expect(doc.sounds[0].volume).toBe(0);
    expect(doc.sounds[0].unmuteTo).toBe(0.15);
    await page.getByRole('button', { name: /^Unmute E2E music/ }).click();
    await page.getByTestId('edit-sound-duck').uncheck();
    await saved(page);
    doc = await docOf(page, id);
    expect(doc.sounds[0].volume).toBe(0.15);
    expect(doc.sounds[0].duck).toBe(false);
    await page.getByTestId('edit-sound-duck').check();

    // Split at the playhead with S, undo; duplicate with Cmd/Ctrl+D; delete the copy.
    await blocks(page).first().click({ position: { x: 20, y: 20 } });
    await seek(page, doc.sounds[0].at + 2);
    await page.keyboard.press('s');
    await expect(blocks(page)).toHaveCount(2);
    await undo(page);
    await expect(blocks(page)).toHaveCount(1);
    await blocks(page).first().click({ position: { x: 20, y: 20 } });
    await page.keyboard.press('ControlOrMeta+d');
    await expect(blocks(page)).toHaveCount(2);
    await page.keyboard.press('Delete');
    await expect(blocks(page)).toHaveCount(1);

    // An effect at 0, looped up to the playhead at 4.5 s: it repeats back to back and ends there.
    await seek(page, 0);
    await page.getByTestId('edit-library-sound').filter({ hasText: 'E2E ding' }).locator('xpath=..').getByTestId('edit-library-add').click();
    await saved(page);
    doc = await docOf(page, id);
    const ding = doc.sounds.find((s) => s.name === 'E2E ding')!;
    expect(ding.volume).toBe(1);
    expect(ding.duck).toBeFalsy();
    await seek(page, 4.5);
    await page.getByRole('button', { name: 'Loop to fill' }).click();
    await saved(page);
    doc = await docOf(page, id);
    const dings = doc.sounds.filter((s) => s.name === 'E2E ding').sort((a, b) => a.at - b.at);
    expect(dings.length).toBe(5);
    expect(near(dings[4].at + dings[4].end - dings[4].start, 4.5, 0.01)).toBe(true);

    // Keep the second ding with its moment, then cut 0.2..0.6 s: the kept one moves 0.4 s earlier with what is said
    // there; the free ones stay on the edit's time.
    await page.getByTestId('edit-sound-item').filter({ hasText: 'E2E ding' }).nth(1).click();
    await page.getByTestId('edit-sound-anchor').check();
    await saved(page);
    const keptId = (await docOf(page, id)).sounds.filter((s) => s.anchor !== undefined)[0].id;
    const keptBefore = (await docOf(page, id)).sounds.find((s) => s.id === keptId)!;
    await selectRange(page, 0.2, 0.6);
    await page.keyboard.press('Delete');
    await saved(page);
    doc = await docOf(page, id);
    const keptAfter = doc.sounds.find((s) => s.id === keptId)!;
    expect(near(keptAfter.at, keptBefore.at - 0.4, 0.02)).toBe(true);
    const free = doc.sounds.filter((s) => s.name === 'E2E ding' && s.anchor === undefined).sort((a, b) => a.at - b.at);
    expect(free.map((s) => s.at)).toEqual(dings.filter((d) => d.id !== keptId).map((d) => d.at));
    await undo(page);

    // Intro and outro from the library.
    await (await libraryRow(page, 'E2E music')).click();
    await page.getByRole('button', { name: 'Use as intro' }).click();
    await page.getByRole('button', { name: 'Use as outro' }).click();
    await saved(page);
    doc = await docOf(page, id);
    const intro = doc.sounds.find((s) => s.name.endsWith('(intro)'))!;
    const outro = doc.sounds.find((s) => s.name.endsWith('(outro)'))!;
    expect(intro.at).toBe(0);
    expect(intro.fadeOut!).toBeGreaterThan(1);
    expect(near(outro.at + outro.end - outro.start, await total(page), 0.01)).toBe(true);
    await page.screenshot({ path: test.info().outputPath('sounds-timeline.png') });

    // Plays through the preview: sounds are scheduled while playing and stop on pause.
    await seek(page, 0);
    await page.keyboard.press('Space');
    await page.waitForTimeout(1500);
    const playing = await page.evaluate(() => (window as unknown as { __cuePlayer: { sounds: { probe(): { voices: unknown[] } } } }).__cuePlayer.sounds.probe().voices.length);
    expect(playing).toBeGreaterThan(0);
    await page.keyboard.press('k');
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as unknown as { __cuePlayer: { sounds: { probe(): { voices: unknown[] } } } }).__cuePlayer.sounds.probe().voices.length)).toBe(0);
    expect(await playhead(page)).toBeGreaterThan(1);

    // Reload: everything is still there.
    const before = await docOf(page, id);
    await open(page, id);
    await expect(blocks(page)).toHaveCount(before.sounds.length);
    await page.screenshot({ path: test.info().outputPath('sounds-reloaded.png') });
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
    await removeSoundsNamed(page, 'E2E ');
    fs.rmSync(fx.dir, { recursive: true, force: true });
  }
});

async function exportWav(page: Page, id: string, rev: number, out: string): Promise<void> {
  const r = await api(page, 'POST', `/api/edits/${id}/exports`, { kind: 'audio', audioFormat: 'wav', rev });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  const exportId = (r.body as unknown as { export: { id: string } }).export.id;
  for (let i = 0; i < 240; i++) {
    const v = (await api(page, 'GET', `/api/exports/${exportId}`)).body as unknown as { export: { status: string; error?: string } };
    if (v.export.status === 'ready') break;
    expect(v.export.status, v.export.error).not.toBe('error');
    await page.waitForTimeout(1000);
  }
  const dl = (await api(page, 'GET', `/api/exports/${exportId}/download`)).body as unknown as { files: Array<{ url: string }> };
  const bytes = await (await fetch(dl.files[0].url)).arrayBuffer();
  fs.writeFileSync(out, Buffer.from(bytes));
  await api(page, 'DELETE', `/api/exports/${exportId}`);
}

test('editor sounds: click-track sync across a cut, and preview against export when ducking', async ({ page }) => {
  const take = process.env.SOUND_TAKE;
  test.skip(!take, 'set SOUND_TAKE to a take with speech and 14 kHz ticks on every whole second');
  test.setTimeout(600_000);
  await signIn(page);
  const fx = soundFixtures();
  await removeEditsNamed(page, take!, NAME);
  await removeSoundsNamed(page, 'E2E '); // also what a crashed earlier run left
  const made = await api(page, 'POST', '/api/edits', { recordingId: take, name: `${NAME} measure` });
  const edit = made.body!.edit!;
  try {
    const clicks = (await uploadSoundApi(page, fx.clicks)).sound as LibrarySound;
    const music = (await uploadSoundApi(page, fx.music)).sound as LibrarySound;
    // Sync: a cut from 10 to 14 s; the click track on edited time ticks with the take's ticks on both sides of it.
    const base = edit.doc as unknown as Doc & Record<string, unknown>;
    const syncDoc = { ...base, clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 14, end: 30 }], sounds: [{ id: 'k', src: clicks.src, name: 'clicks', at: 0, start: 0, end: 30, volume: 1 }] };
    const s1 = await api(page, 'PUT', `/api/edits/${edit.id}`, { rev: edit.rev, doc: syncDoc });
    await page.goto(`/dashboard/edit/${edit.id}`);
    await editorUp(page);
    await page.waitForTimeout(3000);
    await startListening(page);
    await seek(page, 6.5);
    await page.keyboard.press('Space');
    await page.waitForTimeout(7500);
    await page.keyboard.press('k');
    const heard = await stopListening(page);
    const offsets = pairOffsets(heard.soundClicks, heard.speechClicks, heard.rate);
    const worst = Math.max(...offsets.map(Math.abs));
    const mean = offsets.reduce((x, y) => x + y, 0) / offsets.length;
    test.info().annotations.push({ type: 'sync', description: `${offsets.length} ticks, mean ${mean.toFixed(1)} ms, worst ${worst.toFixed(1)} ms: ${offsets.map((o) => o.toFixed(1)).join(' ')}` });
    expect(offsets.length).toBeGreaterThanOrEqual(5);
    // Measured 2026-11-20: 3 to 4 ms either side of the cut.
    expect(worst).toBeLessThan(20);

    // Ducking: music at 15% lowered under speech, no cuts, loudness off; export with and without it.
    const rev1 = (s1.body as unknown as { rev: number }).rev;
    const plain = { ...base, clips: [{ id: 'a', start: 0, end: 30 }], sounds: [], audio: { loudness: 'off' } };
    const withMusic = { ...plain, sounds: [{ id: 'm', src: music.src, name: 'music', at: 0, start: 0, end: 30, volume: 0.15, duck: true }] };
    const s2 = await api(page, 'PUT', `/api/edits/${edit.id}`, { rev: rev1, doc: plain });
    const revPlain = (s2.body as unknown as { rev: number }).rev;
    await exportWav(page, edit.id, revPlain, `${fx.dir}/plain.wav`);
    const s3 = await api(page, 'PUT', `/api/edits/${edit.id}`, { rev: revPlain, doc: withMusic });
    await exportWav(page, edit.id, (s3.body as unknown as { rev: number }).rev, `${fx.dir}/music.wav`);
    const a = decodeLeft(`${fx.dir}/music.wav`);
    const b = decodeLeft(`${fx.dir}/plain.wav`);
    const diff = new Float32Array(Math.min(a.length, b.length));
    for (let i = 0; i < diff.length; i++) diff[i] = a[i] - b[i];
    const exported = windowsDb(diff);

    await page.goto(`/dashboard/edit/${edit.id}`);
    await editorUp(page);
    await page.waitForTimeout(3000);
    await startListening(page);
    await seek(page, 0);
    await page.keyboard.press('Space');
    await page.waitForTimeout(24_000);
    await page.keyboard.press('k');
    const duck = await stopListening(page);
    // The first speech tick is the take's whole second k0; preview window j starts at edited k0 + (dbStart + j*W - tick0)/rate.
    const tick0 = duck.speechClicks[0];
    const k0 = 0;
    const W = duck.rate / 20;
    const diffs: number[] = [];
    duck.soundDb.forEach((db, j) => {
      const t = k0 + (duck.dbStart + j * W - tick0) / duck.rate;
      const e = Math.round(t * 20);
      if (t < 0.5 || e >= exported.length || exported[e] < -60) return;
      diffs.push(db - exported[e]);
    });
    const sorted = diffs.map(Math.abs).sort((x, y) => x - y);
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const median = sorted[Math.floor(sorted.length / 2)];
    const depth = Math.min(...exported.slice(20, 480)) - Math.max(...exported.slice(20, 480));
    test.info().annotations.push({ type: 'duck', description: `${diffs.length} windows of 50 ms: median |preview - export| ${median.toFixed(2)} dB, 95th percentile ${p95.toFixed(2)} dB, worst ${sorted[sorted.length - 1].toFixed(2)} dB; export ducking range ${depth.toFixed(1)} dB` });
    // Measured 2026-11-20: median 0.02 dB, worst 0.05 dB, with 32 dB of ducking.
    expect(median).toBeLessThan(0.5);
    expect(p95).toBeLessThan(1);
  } finally {
    await api(page, 'DELETE', `/api/edits/${edit.id}`);
    await removeSoundsNamed(page, 'E2E ');
    fs.rmSync(fx.dir, { recursive: true, force: true });
  }
});
