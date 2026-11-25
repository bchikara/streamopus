import { test, expect } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, savedTracks } from './support/helpers';

/**
 * Studio shortcuts and marking moments (components/studio/StudioShortcuts.tsx):
 * M and V, the ? list, K and the Mark button during a take, Shift+K to take
 * one back, and the marks under the player in the Library afterwards.
 */

test.beforeEach(() => resetSession());

test('shortcuts: M, V and the list; marks made in a take show in the Library', async ({ page: host }) => {
  await hostEntersStudio(host);
  const stage = host.locator('body');

  await stage.press('m');
  await expect(host.getByTitle('Unmute your mic')).toBeVisible();
  await stage.press('m');
  await expect(host.getByTitle('Unmute your mic')).toHaveCount(0);
  await stage.press('v');
  await expect(host.getByTitle('Turn on your camera')).toBeVisible();
  await stage.press('v');
  await expect(host.getByTitle('Turn off your camera')).toBeVisible();

  await stage.press('?');
  const list = host.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(list.getByText('Talk while muted')).toBeVisible();
  await host.screenshot({ path: test.info().outputPath('shortcuts.png') });
  await host.keyboard.press('Escape');
  await expect(list).toHaveCount(0);

  // No take running: K says why nothing was marked, and there is no Mark button.
  await expect(host.getByRole('button', { name: /Mark this moment/ })).toHaveCount(0);

  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  const taken = () => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(db.markers.countDocuments({takeId:String(s.activeRecordingId)}))`);

  await host.waitForTimeout(3000);
  await stage.press('k');
  await expect(host.getByText(/Marked 0:0\d/)).toBeVisible();
  await host.waitForTimeout(2500);
  await host.getByRole('button', { name: /Mark this moment/ }).click();
  await expect(host.getByRole('button', { name: /Mark this moment\. 2 marked/ })).toBeVisible();
  await host.waitForTimeout(1500);
  await stage.press('k');
  await expect(host.getByRole('button', { name: /Mark this moment\. 3 marked/ })).toBeVisible();
  await host.screenshot({ path: test.info().outputPath('marked.png') });
  await stage.press('Shift+K');
  await expect(host.getByRole('button', { name: /Mark this moment\. 2 marked/ })).toBeVisible();
  expect(taken()).toBe('2');

  await host.waitForTimeout(3000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  const { status } = await savedTracks(started);
  expect(status).toBe('ready');

  // The Library: both marks under the player, in order, at the times they were made.
  const rec = JSON.parse(mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${started})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify({id:String(r._id),at:db.markers.find({takeId:r.tempRecordingId}).sort({atMs:1}).toArray().map(m=>m.atMs)}))`)) as { id: string; at: number[] };
  expect(rec.at.length).toBe(2);
  expect(rec.at[0]).toBeGreaterThan(2500);
  expect(rec.at[0]).toBeLessThan(6000);
  expect(rec.at[1] - rec.at[0]).toBeGreaterThan(2000);
  const answer = await host.evaluate(async ({ api, id }) => {
    const token = localStorage.getItem('token');
    const r = await fetch(`${api}/api/recordings/${id}/markers`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return (await r.json()) as { markers: Array<{ at: number }> };
  }, { api: process.env.E2E_API_URL ?? 'https://localhost:8000', id: rec.id });
  expect(answer.markers.map((m) => Math.round(m.at * 1000))).toEqual(rec.at.map((n) => Math.round(n)));

  // On the session's page: the newest take's transcript view lists both marks under the player.
  await host.goto(`/dashboard/library/${E2E.sessionId}`);
  await host.getByRole('tab', { name: 'Transcript' }).click({ timeout: 60_000 });
  const marks = host.getByRole('region', { name: 'Marked moments' });
  await host.getByRole('list', { name: 'Takes' }).getByRole('button').last().click();
  await expect(marks.getByRole('button')).toHaveCount(2, { timeout: 30_000 });
  await host.screenshot({ path: test.info().outputPath('library.png') });
});
