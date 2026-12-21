import { test, expect } from './support/test';

// Owner, 2026-12-21: How to connect shows no "Works today" chip. Only the
// exceptions (needs Cue to turn it on, not available yet) carry one, on the
// index rows, a guide's page and the in-app guide panel (same StatusLine).
test('How to connect: no "Works today" chip; exceptions keep theirs', async ({ page }) => {
  await page.goto('/help/connect');
  await expect(page.getByRole('heading', { name: 'How to connect' })).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText('Works today', { exact: true })).toHaveCount(0);
  const chips = page.getByTestId('guide-row-status');
  expect(await chips.count()).toBeGreaterThan(0);
  await expect(chips.first()).toHaveText('Works once Cue turns it on');
  // Wide screens: every chip sits right of its text, vertically centred (no mixed wrap).
  await page.setViewportSize({ width: 1440, height: 900 });
  const placed = await chips.evaluateAll((els) => els.map((c) => {
    const r = c.getBoundingClientRect();
    const t = (c.parentElement?.firstElementChild as HTMLElement).getBoundingClientRect();
    return r.left >= t.right && Math.abs((r.top + r.height / 2) - (t.top + t.height / 2)) <= 2;
  }));
  expect(placed.every(Boolean)).toBe(true);
  // A guide that works today: no chip on its page.
  await page.goto('/help/connect/stream-custom');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('[data-testid="guide-status"] .rounded-full')).toHaveCount(0);
  // An exception keeps its chip and note.
  await page.goto('/help/connect/social-youtube');
  await expect(page.getByTestId('guide-status')).toContainText('Works once Cue turns it on', { timeout: 120_000 });
});
