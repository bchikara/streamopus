import { test, expect, type Page } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, LIVEKIT_WS } from './support/helpers';
import { rendererToken } from './support/scenes';
import { openMorePanel } from './support/studioPanels';

/**
 * The live Mixer (tracker live-audio-mixer; components/studio/mixer, components/stage/ProgramAudio.tsx,
 * backend socket/handlers/mixHandlers.ts): the host opens More > Mixer, takes their own mic out of the
 * program, then lowers the guest to 10%. The stream renderer's program level drops by more than 12 dB
 * (what the stream and the program recording hear), the studio's program meter follows, while the
 * guest's own microphone track (what their local recording is made from) is as loud as before. Guests
 * have no Mixer. The fake microphone beeps, so levels are the loudest peak over a few seconds.
 */

const unsetMix = () => mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$unset:{mix:1}})`);
test.beforeEach(() => { resetSession(); unsetMix(); });
test.afterAll(() => { unsetMix(); resetSession(); });

/** The loudest program peak the stream page reports over `ms` (components/stage/ProgramAudio.tsx data-program-db). */
async function programPeak(egress: Page, ms = 5000): Promise<number> {
  return egress.evaluate(async (span) => {
    const el = document.querySelector('[data-testid="program-level"]');
    let best = -60;
    const end = Date.now() + span;
    while (Date.now() < end) { best = Math.max(best, Number(el?.getAttribute('data-program-db') ?? -60)); await new Promise((r) => setTimeout(r, 100)); }
    return best;
  }, ms);
}

/** The loudest peak of the studio's own program meter over `ms`. */
async function studioPeak(host: Page, ms = 5000): Promise<number> {
  return host.evaluate(async (span) => {
    let best = -60;
    const end = Date.now() + span;
    while (Date.now() < end) { best = Math.max(best, Number(document.querySelector('[data-testid="program-meter"]')?.getAttribute('data-db') ?? -60)); await new Promise((r) => setTimeout(r, 100)); }
    return best;
  }, ms);
}

/** The guest's own microphone track (as getUserMedia gave it, what the local recorder reads): its loudest peak over `ms`, and whether it is on. */
async function ownMicPeak(guest: Page, ms = 3500): Promise<{ db: number; enabled: boolean }> {
  return guest.evaluate(async (span) => {
    const tracks = ((window as unknown as { __mics?: MediaStreamTrack[] }).__mics ?? []).filter((t) => t.readyState === 'live');
    const t = tracks[tracks.length - 1];
    if (!t) return { db: -100, enabled: false };
    const ctx = new AudioContext();
    const an = ctx.createAnalyser();
    an.fftSize = 2048;
    ctx.createMediaStreamSource(new MediaStream([t])).connect(an);
    await ctx.resume();
    const buf = new Float32Array(an.fftSize);
    let peak = 0;
    const end = Date.now() + span;
    while (Date.now() < end) {
      an.getFloatTimeDomainData(buf);
      for (const v of buf) peak = Math.max(peak, Math.abs(v));
      await new Promise((r) => setTimeout(r, 30));
    }
    await ctx.close();
    return { db: peak > 0 ? 20 * Math.log10(peak) : -100, enabled: t.enabled };
  }, ms);
}

test('the host lowers a guest in the program: the stream drops, the guest\'s own track does not', async ({ page: host, browser }) => {
  test.setTimeout(720_000);
  await hostEntersStudio(host);
  const { ctx: gctx, page: guest } = await newPerson(browser);
  await guest.addInitScript(() => {
    const w = window as unknown as { __mics: MediaStreamTrack[] };
    w.__mics = [];
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => { const s = await gum(c); w.__mics.push(...s.getAudioTracks()); return s; };
  });
  await guestJoins(guest, 'Mix Guest');
  await bringOn(host, 'Mix Guest');

  const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  const egress = await rctx.newPage();
  await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
  await expect(egress.getByTestId('program-level')).toHaveAttribute('data-via-mix', 'true', { timeout: 60_000 });

  await openMorePanel(host, 'Mixer');
  const panel = host.getByTestId('mixer-panel');
  await expect(panel).toBeVisible({ timeout: 30_000 });
  const hostId = mongo(`print(String(db.users.findOne({email:"${E2E.email}"})._id))`);
  const people = panel.getByRole('region', { name: 'People on stage' }).locator('[data-testid^="mixer-row-"]');
  await expect(people).toHaveCount(2, { timeout: 60_000 });
  const guestRow = people.filter({ hasText: 'Mix Guest' });
  const guestId = (await guestRow.getAttribute('data-testid'))!.replace('mixer-row-', '');

  // Only the guest in the program: the host's own mic out (program only; the host is still heard in the room).
  await panel.getByTestId(`mixer-row-${hostId}`).getByRole('button', { name: /^Mute .* in the program$/ }).click();
  await expect.poll(() => mongo(`print(JSON.stringify((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).mix||{}).people||{}))`), { timeout: 15_000 }).toContain('"muted":true');

  await expect.poll(() => programPeak(egress, 2500), { timeout: 60_000 }).toBeGreaterThan(-30);
  const before = await programPeak(egress);
  const beforeStudio = await studioPeak(host);
  const ownBefore = await ownMicPeak(guest);

  await guestRow.getByRole('slider', { name: /level$/ }).fill('10');
  await expect(guestRow).toContainText('10%');
  await expect.poll(() => mongo(`print(((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).mix||{}).people||{})["${guestId}"]?.gain ?? 1)`), { timeout: 15_000 }).toBe('0.1');
  await host.waitForTimeout(1500);
  const after = await programPeak(egress);
  const afterStudio = await studioPeak(host);
  const ownAfter = await ownMicPeak(guest);
  process.stdout.write(`\n[mixer] stream ${before} -> ${after} dB, studio meter ${beforeStudio} -> ${afterStudio} dB, guest's own mic ${ownBefore.db.toFixed(1)} -> ${ownAfter.db.toFixed(1)} dB\n`);
  await host.screenshot({ path: test.info().outputPath('mixer.png') });

  expect(after).toBeLessThan(before - 12);
  expect(afterStudio).toBeLessThan(beforeStudio - 12);
  expect(ownAfter.enabled).toBe(true);
  expect(Math.abs(ownAfter.db - ownBefore.db)).toBeLessThan(3);

  // Guests have no Mixer.
  // Guests have no Mixer anywhere on their rail (it is run-only), and nothing of the mix in their page.
  await expect(guest.getByRole('tab', { name: 'People' })).toBeVisible();
  await expect(guest.getByRole('tab', { name: /Mixer/ })).toHaveCount(0);
  await expect(guest.getByRole('menuitem', { name: 'Mixer', exact: true })).toHaveCount(0);
  await expect(guest.getByTestId('mixer-panel')).toHaveCount(0);

  await rctx.close();
  await gctx.close();
});
