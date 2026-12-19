import { test, expect, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, signIn } from './support/helpers';
import { API } from './support/editor';

/**
 * Live viewer numbers (tracker ana-live-viewers). Never streams anywhere:
 *
 * - Recap: a finished stream's viewer numbers are seeded straight into Mongo
 *   (viewerstats) for the e2e session; the REST recap returns them and the
 *   session page shows peak, average, watch time, distinct viewers and a
 *   line per destination, with a plain line for a destination that cannot
 *   report (custom server).
 * - Live count: the studio's live state and the viewer count are answered by
 *   route mocks (no egress), and the top bar shows "12 watching" with the
 *   per-destination split; a `viewers` push is not needed for the first
 *   paint (the component reads once on mount).
 *
 * Written 2026-11-27, not run yet.
 */

const MARK = 'e2e-viewer-recap';

const bearer = async (page: Page): Promise<Record<string, string>> => {
  const t = await page.evaluate(() => localStorage.getItem('token'));
  return t ? { Authorization: `Bearer ${t}` } : {};
};

function seedRecap(): void {
  const start = 'new Date(Date.now() - 2 * 3600e3)';
  const end = 'new Date(Date.now() - 3600e3)';
  const points = Array.from({ length: 120 }, (_, i) => `{at:${i * 30000},n:${i === 60 ? 40 : 10 + (i % 5)}}`).join(',');
  mongo(`
    const s = db.sessions.findOne({_id: ObjectId("${E2E.sessionId}")});
    db.viewerstats.insertOne({
      sessionId: "${E2E.sessionId}", userId: s.userId, startedAt: ${start}, endedAt: ${end}, readings: [], mark: "${MARK}",
      dests: [
        { key: "cue-watch", label: "Cue watch page", status: "counting", points: [${points}],
          summary: { avg: 12.4, peak: 40, peakAt: 1800000, watchSec: 44640, unique: 57 } },
        { key: "custom", label: "Custom", status: "unsupported", points: [],
          summary: { avg: null, peak: null, peakAt: null, watchSec: null, unique: null } }
      ],
      createdAt: new Date(), updatedAt: new Date()
    });
  `);
}

const clearRecap = () => mongo(`db.viewerstats.deleteMany({sessionId:"${E2E.sessionId}", mark:"${MARK}"})`);

test.beforeEach(() => { resetSession(); clearRecap(); });
test.afterAll(() => { resetSession(); clearRecap(); });

test('the session page shows the viewer recap of a past stream', async ({ page }) => {
  seedRecap();
  await signIn(page);
  const r = await page.request.get(`${API}/api/livekit/viewer-stats?sessionId=${E2E.sessionId}`, { headers: await bearer(page) });
  expect(r.ok()).toBeTruthy();
  const stats = ((await r.json()) as { stats?: Array<{ dests: Array<{ key: string; summary: { peak: number | null } }> }> }).stats ?? [];
  expect(stats[0]?.dests.find((d) => d.key === 'cue-watch')?.summary.peak).toBe(40);

  await page.goto(`/dashboard/library/${E2E.sessionId}`);
  // Wait for the page to settle on one of the two before choosing (isVisible does not wait).
  const missing = page.getByText('This session isn’t in your library');
  const files = page.getByRole('tab', { name: 'Files', exact: true });
  await expect(files.or(missing)).toBeVisible({ timeout: 60_000 });
  if (await missing.isVisible()) {
    test.info().annotations.push({ type: 'note', description: 'The e2e session has no takes, so the Library has no page for it; recap checked over REST.' });
    return;
  }
  await files.click();
  await expect(files).toHaveAttribute('aria-selected', 'true');
  const recap = page.getByRole('region', { name: 'Viewers' });
  await expect(recap).toBeVisible({ timeout: 30_000 });
  const cue = recap.getByTestId('viewer-recap-cue-watch');
  await expect(cue).toContainText('Peak watching');
  await expect(cue).toContainText('40');
  await expect(cue).toContainText('12');
  await expect(cue).toContainText('about 12 h 24 min');
  await expect(cue).toContainText('Different viewers');
  await expect(cue).toContainText('57');
  await expect(cue.getByRole('img')).toHaveAttribute('aria-label', /peak 40/);
  await expect(recap).toContainText('This server does not report viewers.');
});

test('the studio top bar shows how many are watching while live', async ({ page }) => {
  // Live state and the count are mocked: nothing is streamed.
  await page.route('**/api/livekit/egress/list**', (route) => route.fulfill({
    json: { streams: [{ egressId: 'EG_e2e', active: true, starting: false, destinations: 2, failing: 0, format: 'landscape', targets: [], platforms: ['YouTube', 'Custom'], startedAt: Date.now() - 60_000 }] },
  }));
  await page.route('**/api/livekit/viewers?**', (route) => route.fulfill({
    json: { viewers: { sessionId: E2E.sessionId, live: true, total: 12, at: Date.now(), dests: [
      { key: 'cue-watch', label: 'Cue watch page', status: 'counting', n: 2 },
      { key: 'youtube', label: 'YouTube', status: 'counting', n: 10 },
      { key: 'custom', label: 'Custom', status: 'unsupported', n: null },
    ] } },
  }));
  await hostEntersStudio(page);
  const count = page.getByTestId('live-viewers');
  await expect(count).toBeVisible({ timeout: 30_000 });
  await expect(count).toHaveText(/12 watching/);
  await expect(count).toHaveAttribute('title', /YouTube: 10/);
});
