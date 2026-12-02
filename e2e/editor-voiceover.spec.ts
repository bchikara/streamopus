import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, removeEditsNamed, saved, seek, selectRange, findAudioTake } from './support/editor';

/**
 * Voiceover recording in the editor (components/tape/edit/voiceover,
 * lib/edit/voiceover.ts) with Chrome's fake microphone (playwright.config.ts
 * runs Chrome with --use-fake-device-for-media-stream, which beeps): set up
 * the mic and see the level move, record at 2 s with the 3-2-1 and the video
 * playing, stop with Space, the take uploaded through the Sound library and
 * placed as a 'voice' row at 2 s; Retake puts a new file in the same row;
 * Replace selection records over 5..7 s and stops by itself at 7 s with the
 * people muted there; the inspector's mute switch; a failed upload kept and
 * sent with Try again; the mic going away mid-take keeps what was recorded;
 * a reload mid-take offers the take back. A second test refuses the mic.
 * Everything made is named "E2E voiceover"; the takes it uploaded are deleted
 * at the end.
 *
 * NOT RUN YET (written 2026-11-24 while the main suite was running).
 */

const NAME = 'E2E voiceover';
// An audio-only take of the test account: CI's (E2E_AUDIO_TAKE, made by audio-only.spec), else the newest one in the database.
const TAKE = process.env.E2E_AUDIO_TAKE ?? findAudioTake();
type Sound = { id: string; src: string; name: string; at: number; start: number; end: number; volume: number; kind?: string; replace?: boolean; duck?: boolean };
type Doc = { sounds: Sound[] };

const docOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as Doc;
const voices = async (page: Page, id: string) => (await docOf(page, id)).sounds.filter((s) => s.kind === 'voice').sort((a, b) => a.at - b.at);
const len = (s: Sound) => s.end - s.start;
const card = (page: Page) => page.getByTestId('edit-voiceover');

/** Every MediaStream the page opens, so the test can make a microphone "go away". */
const keepStreams = () => {
  const w = window as unknown as { __voStreams: MediaStream[] };
  w.__voStreams = [];
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => { const s = await real(c); w.__voStreams.push(s); return s; };
};

async function soundIds(page: Page): Promise<Set<string>> {
  const r = await api(page, 'GET', '/api/edit-sounds');
  return new Set(((r.body as unknown as { sounds?: Array<{ id: string }> }).sounds ?? []).map((s) => s.id));
}

async function open(page: Page, id: string): Promise<void> {
  await page.goto(`/dashboard/edit/${id}`);
  await editorUp(page);
  await page.getByRole('tab', { name: 'Sound' }).click();
}

/** Records from wherever the session puts the playhead, for about `sec` seconds, then stops with Space. */
async function recordFor(page: Page, sec: number, button = 'edit-voiceover-record'): Promise<void> {
  await page.getByTestId(button).click();
  await expect(page.getByTestId('edit-voiceover-countdown')).toBeVisible();
  await expect(page.getByTestId('edit-voiceover-live')).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(sec * 1000);
  await page.keyboard.press('Space');
  await expect(card(page)).toHaveAttribute('data-phase', /ready|idle/, { timeout: 60_000 });
}

test('voiceover: record at the playhead, retake, replace a selection, failed upload, lost mic, reload mid-take', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(keepStreams);
  page.on('dialog', (d) => void d.accept());
  await signIn(page);
  await removeEditsNamed(page, TAKE, NAME);
  const before = await soundIds(page);
  const made = await api(page, 'POST', '/api/edits', { recordingId: TAKE, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  try {
    await open(page, id);
    // Mic set up: the picker lists the fake device and the meter moves with its beeps.
    await page.getByTestId('edit-voiceover-start').click();
    await expect(page.getByTestId('edit-voiceover-mic')).toBeVisible();
    // Chrome's fake mic beeps once a second, so the meter moves for about 0.2 s of each second: read it often (the
    // default poll slows to once a second and can keep landing between beeps).
    await expect.poll(async () => Number(await page.getByTestId('edit-voiceover-meter').getAttribute('data-level')), { timeout: 10_000, intervals: [50] }).toBeGreaterThan(0);
    await page.screenshot({ path: test.info().outputPath('voiceover-ready.png') });

    // A take at 2 s, about 3 s long: the video plays while recording; the row lands at 2 s as a voice.
    await seek(page, 2);
    await recordFor(page, 3);
    await expect(page.getByTestId('edit-sound-block')).toHaveCount(1, { timeout: 60_000 });
    await saved(page);
    let vs = await voices(page, id);
    expect(vs).toHaveLength(1);
    expect(vs[0].at).toBeCloseTo(2, 2);
    expect(vs[0].name).toBe('Voiceover 1');
    expect(vs[0].volume).toBe(1);
    expect(vs[0].duck).toBe(false);
    expect(vs[0].replace).toBeUndefined();
    expect(vs[0].start).toBeLessThan(1);
    expect(len(vs[0])).toBeGreaterThan(2.4);
    expect(len(vs[0])).toBeLessThan(4.2);
    await page.screenshot({ path: test.info().outputPath('voiceover-take.png') });

    // Retake: a new file in the same row.
    const first = vs[0];
    await page.getByTestId('edit-voiceover-retake').click();
    await expect(page.getByTestId('edit-voiceover-live')).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(2000);
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
    await saved(page);
    vs = await voices(page, id);
    expect(vs).toHaveLength(1);
    expect(vs[0].id).toBe(first.id);
    expect(vs[0].src).not.toBe(first.src);
    expect(vs[0].at).toBeCloseTo(2, 2);

    // Replace 5..7 s: stops by itself at 7 s, mutes the people there.
    await selectRange(page, 5, 7);
    await page.getByTestId('edit-voiceover-replace').check();
    await page.getByTestId('edit-voiceover-record').click();
    await expect(page.getByTestId('edit-voiceover-live')).toBeVisible({ timeout: 10_000 });
    await expect(card(page)).toHaveAttribute('data-phase', /saving|ready/, { timeout: 15_000 });
    await expect(card(page)).toHaveAttribute('data-phase', 'ready', { timeout: 60_000 });
    await saved(page);
    vs = await voices(page, id);
    const over = vs.find((s) => s.replace === true)!;
    expect(over.at).toBeCloseTo(5, 1);
    expect(len(over)).toBeLessThanOrEqual(2.001);
    expect(len(over)).toBeGreaterThan(1.5);
    // The inspector's switch takes the muting off and on.
    await page.getByTestId('edit-sound-replace').uncheck();
    await saved(page);
    expect((await voices(page, id)).find((s) => s.id === over.id)!.replace).toBeUndefined();
    await page.getByTestId('edit-sound-replace').check();
    await saved(page);

    // Upload fails: the take is kept and goes up with Try again.
    await page.route('**/api/edit-sounds', (r) => (r.request().method() === 'POST' ? r.abort('failed') : r.continue()));
    await seek(page, 9);
    await recordFor(page, 2);
    await expect(page.getByTestId('edit-voiceover-problem')).toHaveAttribute('data-kind', 'upload', { timeout: 30_000 });
    await page.unroute('**/api/edit-sounds');
    await page.getByTestId('edit-voiceover-problem').getByRole('button', { name: 'Try again' }).click();
    await expect.poll(async () => (await voices(page, id)).length, { timeout: 60_000 }).toBe(3);

    // The microphone goes away mid-take: what was recorded is kept, and the card says so calmly.
    // At the start (0-1.5 s is free before the first take): CI's audio take is about 11 s, too short for one after 11 s.
    await seek(page, 0.1);
    await page.getByTestId('edit-voiceover-record').click();
    await expect(page.getByTestId('edit-voiceover-live')).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { for (const s of (window as unknown as { __voStreams: MediaStream[] }).__voStreams) for (const t of s.getAudioTracks()) t.dispatchEvent(new Event('ended')); });
    await expect(page.getByTestId('edit-voiceover-problem')).toHaveAttribute('data-kind', 'lost', { timeout: 30_000 });
    await expect.poll(async () => (await voices(page, id)).length, { timeout: 60_000 }).toBe(4);

    // Reload mid-take: the take is offered back and lands where it was recorded.
    await page.getByTestId('edit-voiceover-start').click();
    // 6.2-8.7 s is free between the earlier takes.
    await seek(page, 6.2);
    await page.getByTestId('edit-voiceover-record').click();
    await expect(page.getByTestId('edit-voiceover-live')).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(2500);
    await page.reload();
    await editorUp(page);
    await page.getByRole('tab', { name: 'Sound' }).click();
    await expect(page.getByTestId('edit-voiceover-recovered')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('edit-voiceover-recovered').getByRole('button', { name: /^Add it/ }).click();
    await expect.poll(async () => (await voices(page, id)).length, { timeout: 60_000 }).toBe(5);
    expect((await voices(page, id)).some((s) => Math.abs(s.at - 6.2) < 0.01)).toBe(true);
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
    for (const sid of await soundIds(page)) if (!before.has(sid)) await api(page, 'DELETE', `/api/edit-sounds/${sid}`);
  }
});

test('voiceover: a refused microphone says how to allow it, calmly', async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')); });
  await signIn(page);
  await removeEditsNamed(page, TAKE, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: TAKE, name: NAME });
  const id = made.body!.edit!.id;
  try {
    await open(page, id);
    await page.getByTestId('edit-voiceover-start').click();
    const problem = page.getByTestId('edit-voiceover-problem');
    await expect(problem).toHaveAttribute('data-kind', 'denied');
    await expect(problem).toContainText('Allow it from the icon at the left of the address bar');
    await expect(problem).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('edit-voiceover-record')).toHaveCount(0);
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
