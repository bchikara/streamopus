import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed, saved, seek, undo } from './support/editor';

/**
 * One-click J and L cuts (lib/edit/jlCut.ts, transitions/SoundAcross.tsx) on the test account's
 * two-person video take:
 * - cut 4 s out of the middle so the two clips are apart in the take; pick clip 2, open its sound:
 *   "Sound across the cut into clip 2"; J-cut: both sounds become rows, clip 2's row starts 12 frames
 *   before its picture and reads the take from 0.4 s before the clip;
 * - drag the amount to 20 frames (one undo step), Undo back to 12;
 * - play across the cut and read the preview's own sync probe (every voice within 60 ms);
 * - L-cut: clip 1's row runs on past its picture; Plain: both sounds back on their clips, no rows;
 * - the cut's Transitions panel offers the same choice; reload keeps an L-cut.
 * The edit is named "E2E jl cut" and deleted at the end.
 * NOT RUN YET (written next to the feature; run it with the dev servers up).
 */

const NAME = 'E2E jl cut';
type Clip = { id: string; start: number; end: number; audio?: { detached?: boolean } };
type Sound = { id: string; src: string; at: number; start: number; end: number; clip?: string };
type Doc = { clips: Clip[]; sounds: Sound[] };
type Probe = { clipSound: { probe(t: number): Array<{ row: string; channel: string; error: number | null }> }; time: number; play(): void; pause(): void };

const docOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as Doc;
const clips = (page: Page) => page.getByTestId('edit-clip');
const rowOf = (d: Doc, clip: string) => d.sounds.find((s) => s.src === 'take' && s.clip === clip);
const probe = (page: Page) => page.evaluate(() => { const p = (window as unknown as { __cuePlayer: Probe }).__cuePlayer; return p.clipSound.probe(p.time); });

test('J and L cuts: one click, drag the amount, undo, play across, plain again, reload', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await removeEditsNamed(page, takeId, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  const take = made.body!.edit!.doc.clips[0];
  // Two clips 4 s apart in the take: 0..6 and 10..end.
  const put = await api(page, 'PUT', `/api/edits/${id}`, { doc: { ...made.body!.edit!.doc, clips: [{ id: 'one', start: take.start, end: take.start + 6 }, { id: 'two', start: take.start + 10, end: take.end }] }, rev: made.body!.edit!.rev });
  expect(put.status).toBe(200);
  try {
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    await expect(clips(page)).toHaveCount(2);

    // J-cut from clip 2's sound card.
    await clips(page).nth(1).locator('[data-role="grip"]').click();
    await page.getByTestId('edit-clip-sound-open').click();
    const across = page.getByRole('region', { name: 'Sound across the cut' }).first();
    await expect(across).toBeVisible();
    await across.getByTestId('edit-jl-j').click();
    await expect(page.getByTestId('edit-sound-block')).toHaveCount(2);
    await expect(page.getByTestId('edit-jl-frames').first()).toHaveText('12 frames');
    await saved(page);
    let doc = await docOf(page, id);
    const [one, two] = doc.clips;
    expect(one.audio?.detached).toBe(true);
    expect(two.audio?.detached).toBe(true);
    expect(rowOf(doc, two.id)!.at).toBeCloseTo(6 - 0.4, 2);
    expect(rowOf(doc, two.id)!.start).toBeCloseTo(two.start - 0.4, 2);
    expect(rowOf(doc, one.id)!.end).toBeCloseTo(one.end - 0.4, 2);

    // Drag the amount to 20 frames: one step; Undo goes back to 12.
    const amount = page.getByTestId('edit-jl-amount').first();
    await amount.fill('20');
    await amount.blur();
    await expect(page.getByTestId('edit-jl-frames').first()).toHaveText('20 frames');
    await saved(page);
    doc = await docOf(page, id);
    expect(rowOf(doc, two.id)!.at).toBeCloseTo(6 - 20 / 30, 2);
    await undo(page);
    await expect(page.getByTestId('edit-jl-frames').first()).toHaveText('12 frames');

    // Play across the cut: the early sound is in sync with the clock.
    await seek(page, 5);
    await page.evaluate(() => (window as unknown as { __cuePlayer: Probe }).__cuePlayer.play());
    await page.waitForTimeout(1200);
    const voices = await probe(page);
    await page.evaluate(() => (window as unknown as { __cuePlayer: Probe }).__cuePlayer.pause());
    expect(voices.length).toBeGreaterThan(0);
    for (const v of voices) expect(Math.abs(v.error ?? 0)).toBeLessThan(0.06);

    // L-cut, then Plain.
    await page.getByTestId('edit-jl-l').first().click();
    await saved(page);
    doc = await docOf(page, id);
    expect(rowOf(doc, one.id)!.end).toBeGreaterThan(one.end + 0.1);
    expect(rowOf(doc, two.id)!.at).toBeGreaterThan(6.1);
    await page.getByTestId('edit-jl-plain').first().click();
    await expect(page.getByTestId('edit-sound-block')).toHaveCount(0);
    await saved(page);
    doc = await docOf(page, id);
    expect(doc.sounds).toHaveLength(0);
    expect(doc.clips.every((c) => !c.audio?.detached)).toBe(true);

    // From the cut itself: the Transitions panel has the same choice.
    const join = page.getByTestId('edit-join').first();
    await join.hover();
    await join.click();
    const panelAcross = page.getByRole('region', { name: 'Sound across the cut' }).last();
    await panelAcross.getByTestId('edit-jl-l').click();
    await saved(page);
    expect(rowOf(await docOf(page, id), one.id)!.end).toBeGreaterThan(one.end);

    // Reload keeps the L-cut.
    await page.reload();
    await editorUp(page);
    await expect(page.getByTestId('edit-sound-block')).toHaveCount(2);
    await page.screenshot({ path: test.info().outputPath('jl-cut.png') });
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
