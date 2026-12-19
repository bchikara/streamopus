import { test, expect, type Page } from './support/test';
import { bringOn, guestJoins, hostEntersStudio, newPerson, resetSession } from './support/helpers';

test.beforeEach(() => resetSession());

/**
 * Remote pictures that are really moving on this page: a video whose stream
 * came from the call (not this browser's own camera) with frames
 * advancing. A tile that shows a name on black would not count.
 */
async function movingRemoteVideos(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const remote = Array.from(document.querySelectorAll('video')).filter((v) => {
      const s = v.srcObject;
      return s instanceof MediaStream && s.getVideoTracks().some((t) => t.readyState === 'live' && !/fake_device|camera|webcam/i.test(t.label)) && v.videoWidth > 0;
    });
    const before = remote.map((v) => v.currentTime);
    await new Promise((r) => setTimeout(r, 800));
    return remote.filter((v, i) => v.currentTime > before[i]).length;
  });
}

test('a guest who joins late is seen moving by the host, and sees the host', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  // The host has been in for a while before anyone arrives.
  await host.waitForTimeout(5000);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'Late Guest');
  const t0 = Date.now();
  await bringOn(host, 'Late Guest');
  // The People / Stream view switch shows only when a setup is chosen to go live (lib/studio/sceneVisibility.ts);
  // a plain call is always the People view.
  const people = host.getByRole('radio', { name: 'People' });
  if (await people.count()) await people.click();
  await expect.poll(() => movingRemoteVideos(host), { timeout: 20_000, intervals: [500] }).toBeGreaterThan(0);
  const hostSees = Date.now() - t0;
  await expect.poll(() => movingRemoteVideos(guest), { timeout: 20_000, intervals: [500] }).toBeGreaterThan(0);
  const guestSees = Date.now() - t0;
  test.info().annotations.push({ type: 'timing', description: `host sees guest after ${hostSees} ms, guest sees host after ${guestSees} ms` });
  expect(hostSees).toBeLessThan(10_000);
  await ctx.close();
});
