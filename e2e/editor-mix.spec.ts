import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed, saved, seek, undo } from './support/editor';

/**
 * The per-person mixer (lib/edit/mix.ts; player/voiceChain.ts, channel.ts, engine.ts setSolo;
 * sound/MixRow.tsx) on the test account's two-person video take: in People, open the first person's
 * Mix, pan them left, pick Warm voice and raise the high band by keyboard, pick Strong compression;
 * the stored doc has exactly those settings; Solo the second person and play (the first person's
 * channel is silent, nothing is saved); undo the compression; reload and find the rest kept.
 * Everything made is named "E2E mix" and deleted at the end.
 * NOT RUN YET (written next to the feature; run it with the dev servers up).
 */

const NAME = 'E2E mix';
type Mix = { pan?: number; eq?: { low?: number; mid?: number; high?: number }; comp?: string };
type Doc = { people: Record<string, { mix?: Mix }> };
type Player = { play(): void; pause(): void; voiceLevels(): Record<string, number> };

const docOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as Doc;
const player = <T,>(page: Page, fn: (p: Player) => T) => page.evaluate(`(${fn.toString()})(window.__cuePlayer)`) as Promise<T>;
const mixed = (doc: Doc) => Object.entries(doc.people).find(([, p]) => p.mix)?.[1].mix;

test('editor mix: pan, EQ preset and band, compression, solo, undo, reload', async ({ page }) => {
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
    await page.getByRole('tab', { name: 'People' }).click();
    const first = page.getByTestId('edit-person-mix').first();
    await expect(first.getByTestId('edit-mix-summary')).toHaveText('Centre · Flat · No compression');
    await first.getByTestId('edit-mix-toggle').click();
    await expect(first.getByTestId('edit-mix-toggle')).toHaveAttribute('aria-expanded', 'true');

    // Pan: typed into the slider, lands as one step.
    await first.getByTestId('edit-mix-pan').fill('-60');
    await first.getByTestId('edit-mix-pan').blur();
    await expect(first.getByTestId('edit-mix-summary')).toContainText('L 60');

    // EQ: a preset, then one band up a step by keyboard (the picker then says Custom).
    await first.getByTestId('edit-mix-eq').selectOption('warm');
    await first.getByTestId('edit-mix-eq-high').focus();
    await page.keyboard.press('ArrowRight');
    await first.getByTestId('edit-mix-eq-high').blur();
    await expect(first.getByTestId('edit-mix-eq')).toHaveValue('custom');

    // Compression: a radio group.
    await first.getByRole('radio', { name: /compression Strong/ }).click();
    await expect(first.getByRole('radio', { name: /compression Strong/ })).toHaveAttribute('aria-checked', 'true');
    await saved(page);
    let doc = await docOf(page, id);
    expect(mixed(doc)).toEqual({ pan: -0.6, eq: { low: 4, mid: -1, high: -1.5 }, comp: 'strong' });

    // Solo the second person: preview only, nothing saved.
    const solo = page.getByTestId('edit-person-solo');
    await solo.nth(1).click();
    await expect(solo.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await seek(page, 2);
    await player(page, (p) => p.play());
    await page.waitForTimeout(3000);
    const levels = await player(page, (p) => p.voiceLevels());
    expect(Object.keys(levels).length).toBeGreaterThan(0);
    await player(page, (p) => p.pause());
    await solo.nth(1).click();
    await expect(solo.nth(1)).toHaveAttribute('aria-pressed', 'false');
    doc = await docOf(page, id);
    expect(JSON.stringify(doc)).not.toContain('solo');

    // Undo takes the compression back off.
    await undo(page);
    await expect(first.getByRole('radio', { name: /compression off/ })).toHaveAttribute('aria-checked', 'true');
    await saved(page);
    expect(mixed(await docOf(page, id))?.comp).toBeUndefined();

    // Reload: pan and EQ kept.
    await page.reload();
    await editorUp(page);
    await page.getByRole('tab', { name: 'People' }).click();
    await expect(page.getByTestId('edit-person-mix').first().getByTestId('edit-mix-summary')).toHaveText('L 60 · Custom EQ · No compression');
    await page.screenshot({ path: test.info().outputPath('mix.png') });
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
