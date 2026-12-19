import { test, expect, type Locator, type Page } from './support/test';
import { signIn } from './support/helpers';
import { dropSetups } from './support/scenes';

/**
 * Setups > a show pack setup > Scenes: hovering a scene card shows its move,
 * duplicate and delete buttons above the preview. The pack's preview draws
 * its own stacked layers (Samurai Dawn's alert pill sits top right); those
 * used to paint over the buttons and swallow their clicks.
 */

async function newPackSetup(page: Page, pack: string): Promise<string> {
  await page.goto('/dashboard/setups');
  await page.getByRole('button', { name: 'New setup' }).first().click({ timeout: 120_000 });
  await page.getByRole('region', { name: 'Show packs' }).getByRole('button', { name: new RegExp(pack) }).click();
  await page.getByRole('button', { name: `Use ${pack}` }).click();
  await page.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 120_000 });
  return /setups\/([0-9a-f]{24})/.exec(page.url())![1];
}

/**
 * True when the topmost element at the button's centre is the button or inside it.
 * The preview is pointer-events: none, which elementFromPoint skips, so the
 * test first makes every preview layer hit-testable: a layer painted over the
 * button is then found, as the eye sees it.
 */
const onTop = (button: Locator) => button.evaluate((el) => {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return Boolean(hit && (hit === el || el.contains(hit)));
});

test('a pack scene card shows its hover actions above the preview, and they work', async ({ page }) => {
  const since = Date.now();
  try {
    await signIn(page);
    const setupId = await newPackSetup(page, 'Samurai Dawn');
    await page.goto(`/dashboard/setups?setup=${setupId}&mode=scenes`);
    const cards = page.locator('li').filter({ has: page.getByRole('link', { name: /^Edit / }) });
    await expect(cards.first()).toBeVisible({ timeout: 60_000 });
    const count = await cards.count();
    expect(count).toBeGreaterThan(1);
    await page.addStyleTag({ content: 'a[aria-label^="Edit "] * { pointer-events: auto !important; }' });

    for (let i = 0; i < count; i++) {
      const card = cards.nth(i);
      await card.scrollIntoViewIfNeeded();
      await card.hover();
      const duplicate = card.getByRole('button', { name: /^Duplicate / });
      const remove = card.getByRole('button', { name: /^Delete / });
      await expect(duplicate).toBeVisible();
      await expect(remove).toBeVisible();
      await card.screenshot({ path: test.info().outputPath(`${process.env.SHOT_NAME ?? 'hover'}-${i}.png`) });
      expect.soft(await onTop(duplicate), `duplicate on top in card ${i}`).toBe(true);
      expect.soft(await onTop(remove), `delete on top in card ${i}`).toBe(true);
      const moves = card.getByRole('button', { name: /^Move / });
      for (let j = 0; j < await moves.count(); j++) expect.soft(await onTop(moves.nth(j)), `move ${j} on top in card ${i}`).toBe(true);
    }
    expect(test.info().errors).toHaveLength(0);

    const first = cards.first();
    await first.hover();

    // The buttons take real clicks: duplicate adds a card, delete asks and removes it.
    await first.getByRole('button', { name: /^Duplicate / }).click();
    await expect(cards).toHaveCount(count + 1, { timeout: 20_000 });
    const copy = cards.nth(1);
    await copy.hover();
    await copy.getByRole('button', { name: /^Delete / }).click();
    await copy.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(cards).toHaveCount(count, { timeout: 20_000 });
  } finally { dropSetups(since); }
});
