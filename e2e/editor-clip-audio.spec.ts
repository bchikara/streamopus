import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed, saved, seek, undo } from './support/editor';

/**
 * A clip's own sound in the editor (lib/edit/clipAudio.ts, clipGain.ts, player/clipSound.ts,
 * sound/ClipSoundCard.tsx, timeline/ClipFades.tsx) on the test account's two-person video take:
 * split, pick clip 1, open its sound from the timeline toolbar, set 50% (shown with dB), type a
 * fade in, drag the fade out handle on the clip's top right corner, detach the sound of clip 2
 * (a row under the clips, the clip marked silent), move the row 1 s later with the keyboard,
 * play across it and read the preview's own sync probe, undo, put it back, reload.
 * Everything made is named "E2E clip sound" and deleted at the end.
 * NOT RUN YET (written next to the feature; run it with the dev servers up).
 */

const NAME = 'E2E clip sound';
type Clip = { id: string; start: number; end: number; audio?: { volume?: number; fadeIn?: number; fadeOut?: number; detached?: boolean } };
type Sound = { id: string; src: string; at: number; start: number; end: number; volume: number; clip?: string; anchor?: number };
type Doc = { clips: Clip[]; sounds: Sound[] };

const docOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as Doc;
const clipBlock = (page: Page, i: number) => page.getByTestId('edit-clip').nth(i);
type Probe = { clipSound: { probe(t: number): Array<{ row: string; channel: string; error: number | null }> }; time: number; play(): void; pause(): void };
const probe = (page: Page) => page.evaluate(() => { const p = (window as unknown as { __cuePlayer: Probe }).__cuePlayer; return { t: p.time, voices: p.clipSound.probe(p.time) }; });

test('editor clip sound: volume, fades, detach, move, play, undo, put back, reload', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const take = findVideoTake();
  test.skip(!take, 'needs a two-person video take on the test account');
  await removeEditsNamed(page, take, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: take, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  try {
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    await seek(page, 6);
    await page.keyboard.press('s');
    await expect(page.getByTestId('edit-clip')).toHaveCount(2);

    // Clip 1: volume 50% and a 1 s fade in from the card; fade out by its handle.
    await clipBlock(page, 0).locator('[data-role="grip"]').click();
    await page.getByTestId('edit-clip-sound-open').click();
    const card = page.getByTestId('edit-clip-sound');
    await expect(card).toBeVisible();
    await card.getByTestId('edit-clip-volume-slider').fill('50');
    await card.getByTestId('edit-clip-volume-slider').blur();
    await expect(card.getByTestId('edit-clip-volume')).toHaveText('50% (-6.0 dB)');
    await card.getByTestId('edit-clip-fadein').fill('1');
    await card.getByTestId('edit-clip-fadein').press('Enter');
    const handle = clipBlock(page, 0).locator('[data-clip-fade="out"]');
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 60, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(clipBlock(page, 0).getByTestId('edit-clip-level')).toContainText('50%');
    await saved(page);
    let doc = await docOf(page, id);
    expect(doc.clips[0].audio?.volume).toBe(0.5);
    expect(doc.clips[0].audio?.fadeIn).toBe(1);
    expect(doc.clips[0].audio?.fadeOut ?? 0).toBeGreaterThan(0.2);
    expect(doc.clips[1].audio).toBeUndefined();

    // Clip 2: detach its sound.
    await clipBlock(page, 1).locator('[data-role="grip"]').click();
    await page.getByTestId('edit-clip-sound-open').click();
    await page.getByTestId('edit-clip-detach').click();
    const row = page.getByTestId('edit-sound-block');
    await expect(row).toHaveCount(1);
    await expect(clipBlock(page, 1).getByTestId('edit-clip-silent')).toBeVisible();
    await saved(page);
    doc = await docOf(page, id);
    const r = doc.sounds[0];
    expect(r.src).toBe('take');
    expect(r.clip).toBe(doc.clips[1].id);
    expect(r.start).toBeCloseTo(doc.clips[1].start, 3);
    expect(r.at).toBeCloseTo(doc.clips[0].end - doc.clips[0].start, 2);
    expect(doc.clips[1].audio?.detached).toBe(true);

    // Move it 1 s later (Shift+Right on the block).
    await row.first().focus();
    await page.keyboard.press('Shift+ArrowRight');
    await saved(page);
    doc = await docOf(page, id);
    expect(doc.sounds[0].at).toBeCloseTo(r.at + 1, 2);
    expect(doc.sounds[0].start).toBeCloseTo(r.start, 3);

    // Play across it: every person's element of the row stays within 60 ms of the clock.
    await seek(page, doc.sounds[0].at - 0.5);
    await page.evaluate(() => (window as unknown as { __cuePlayer: Probe }).__cuePlayer.play());
    await page.waitForTimeout(2500);
    const seen = await probe(page);
    await page.evaluate(() => (window as unknown as { __cuePlayer: Probe }).__cuePlayer.pause());
    expect(seen.voices.length).toBeGreaterThan(0);
    for (const v of seen.voices) expect(Math.abs(v.error ?? 0)).toBeLessThan(0.06);

    // Undo the move, then put the sound back from the row.
    await undo(page);
    await saved(page);
    expect((await docOf(page, id)).sounds[0].at).toBeCloseTo(r.at, 2);
    await row.first().click();
    await page.getByTestId('edit-sound-reattach').click();
    await expect(row).toHaveCount(0);
    await saved(page);
    doc = await docOf(page, id);
    expect(doc.sounds).toHaveLength(0);
    expect(doc.clips[1].audio?.detached).toBeFalsy();

    // Reload: clip 1's settings are kept.
    await page.reload();
    await editorUp(page);
    await expect(clipBlock(page, 0).getByTestId('edit-clip-level')).toContainText('50%');
    await page.screenshot({ path: test.info().outputPath('clip-sound.png') });
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
