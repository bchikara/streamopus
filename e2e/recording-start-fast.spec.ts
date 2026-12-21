import { test, expect } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession } from './support/helpers';

/**
 * Record starts in about a second (rec-start-fast, 2026-12-20). Pressing Record took 10-22 s on a loaded machine:
 * the server checked and wrote everything one after another (role, plan, the whole stage state for consent, a
 * Consent upsert that scanned the whole collection, a full session save, the stamp, the Recording, the consent
 * log, talks, a stage broadcast) before it answered. Now the rules' reads run at once, one conditional write
 * claims the take, and the bookkeeping follows the answer (backend socket/handlers/recordingHandlers.ts). Node
 * check with a slowed database: backend/src/socket/__checks__/take-start-fast-db.check.ts.
 */

/** From the click to the studio showing the take running; generous for a shared e2e machine, not 10-22 s. */
const MAX_START_MS = 4000;

test.beforeEach(() => resetSession());
test.afterEach(() => resetSession());

function takesSince(since: number): number {
  return Number(mongo(`print(db.recordings.countDocuments({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since})}}))`));
}

test('Record starts within seconds, and a double click makes one take', async ({ page: host }) => {
  test.setTimeout(3 * 60_000);
  await hostEntersStudio(host);
  const record = host.getByRole('button', { name: /^Record$/ });
  await expect(record).toBeEnabled();

  const since = Date.now();
  // A double click: two start requests at once must make one take.
  await record.dblclick();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  const startedMs = Date.now() - since;
  expect(startedMs, `Record took ${startedMs} ms to start`).toBeLessThan(MAX_START_MS);

  await host.waitForTimeout(3000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  await expect(record).toBeVisible({ timeout: 30_000 });
  expect(takesSince(since - 1000), 'one take for one double click').toBe(1);
});
