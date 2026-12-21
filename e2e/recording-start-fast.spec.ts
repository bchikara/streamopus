import { test, expect } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession } from './support/helpers';

/**
 * Record starts in about a second (rec-start-fast, 2026-12-20). Pressing Record took 10-22 s on a loaded machine:
 * the server checked and wrote everything one after another (role, plan, the whole stage state for consent, a
 * Consent upsert that scanned the whole collection, a full session save, the stamp, the Recording, the consent
 * log, talks, a stage broadcast) before it answered. Now the rules' reads run at once, one conditional write
 * claims the take, and the bookkeeping follows the answer (backend socket/handlers/recordingHandlers.ts). Node
 * check with a slowed database: backend/src/socket/__checks__/take-start-fast-db.check.ts.
 *
 * Two numbers, measured with the 3-2-1 countdown off (it is a deliberate 3 s wait, not start-up time):
 * - the server's answer: the take is dated (session.recordingStartTime, set just before the answer) within
 *   MAX_ANSWER_MS of the click. This is the gate work this fix made parallel; the old sequential path took 10-22 s
 *   here, and it is little affected by a busy e2e machine.
 * - the studio saying "Recording · 0:00": that also waits for this browser's recorder to capture its first piece,
 *   which a heavily loaded machine (load 20+) slows by seconds, so its budget is wider but still far under 10 s.
 */

const MAX_ANSWER_MS = 2500;
const MAX_START_MS = 8000;

test.beforeEach(() => resetSession());
test.afterEach(() => resetSession());

function takesSince(since: number): number {
  return Number(mongo(`print(db.recordings.countDocuments({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since})}}))`));
}

test('Record starts within seconds, and a double click makes one take', async ({ page: host }) => {
  test.setTimeout(3 * 60_000);
  await host.addInitScript(() => { try { window.localStorage.setItem('cue:record-countdown-sec', '0'); } catch { /* fresh profile */ } });
  await hostEntersStudio(host);
  const record = host.getByRole('button', { name: /^Record$/ });
  await expect(record).toBeEnabled();

  const since = Date.now();
  // A double click: two start requests at once must make one take.
  await record.dblclick();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  const startedMs = Date.now() - since;
  const datedAt = Number(mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(s.recordingStartTime ? s.recordingStartTime.getTime() : 0)`));
  const answerMs = datedAt - since;
  test.info().annotations.push({ type: 'record-start-ms', description: `answer ${answerMs}, on screen ${startedMs}` });
  expect(answerMs, 'the take is dated after the click').toBeGreaterThan(0);
  expect(answerMs, `the server answered Record after ${answerMs} ms`).toBeLessThan(MAX_ANSWER_MS);
  expect(startedMs, `Record took ${startedMs} ms to show the take running`).toBeLessThan(MAX_START_MS);

  await host.waitForTimeout(3000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  await expect(record).toBeVisible({ timeout: 30_000 });
  expect(takesSince(since - 1000), 'one take for one double click').toBe(1);
});
