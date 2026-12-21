import { test, expect, type Page } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, savedTracks } from './support/helpers';
import { openMorePanel } from './support/studioPanels';

/**
 * Selective recording and mix-minus (rec-selective-mixminus; backend utils/recordSelection.ts,
 * socket/handlers/recordSelectHandlers.ts; frontend lib/recording/takeStreams.ts, lib/audio/mixMinus.ts),
 * with fake media:
 * - the host leaves the guest's camera out in Recording options; the guest sees one line saying so;
 * - during the take the host leaves the guest's mic out too: the change is stamped on the running take at that
 *   moment, which removes it from the whole take: the saved take has nothing of the guest's (assembly follows the
 *   stamp), while the host's camera is there;
 * - mix-minus on in the Mixer: the guest's player for the host follows the host's program level (50%), and
 *   goes back to full when it is turned off.
 */

const unset = () => mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$unset:{recordSkip:1,recordingSkip:1,mixMinus:1,mix:1}})`);
test.beforeEach(() => { resetSession(); unset(); });
test.afterAll(() => { unset(); resetSession(); });

const GUEST = 'Select Guest';

/** Volumes of the guest page's people players (ParticipantAudioControl), playing ones only. */
const volumes = (guest: Page) => guest.evaluate(() => [...document.querySelectorAll('audio')].filter((a) => a.srcObject).map((a) => Math.round(a.volume * 100) / 100));

test('the host leaves a guest\'s camera out of the take, the guest is told, and mix-minus follows the program levels', async ({ page: host, browser }) => {
  test.setTimeout(600_000);
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  guest.on('console', (m) => { if (/error|warn/.test(m.type()) && /upload|record|segment|take/i.test(m.text())) process.stdout.write(`\n[guest ${m.type()}] ${m.text().slice(0, 400)}\n`); });
  await guestJoins(guest, GUEST);
  await bringOn(host, GUEST);
  await expect(guest.getByTestId('recorded-about-you')).toHaveCount(0);

  // The host leaves the guest's camera out.
  await host.getByRole('button', { name: 'Recording options' }).click();
  const options = host.getByRole('dialog', { name: 'Recording options' });
  const camera = options.getByRole('button', { name: `Record ${GUEST}'s camera` });
  await expect(camera).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
  await camera.click();
  await expect(camera).toHaveAttribute('aria-pressed', 'false', { timeout: 15_000 });
  await expect(options.getByText('Not recording camera')).toBeVisible();
  await expect.poll(() => mongo(`print(JSON.stringify(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).recordSkip||[]))`)).toContain('"camera"');
  await host.keyboard.press('Escape');

  // The guest is told, in one line.
  await expect(guest.getByTestId('recorded-about-you')).toContainText('Not recorded: your camera.', { timeout: 30_000 });

  // A take: the choice is locked, and the guest's camera is never saved.
  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.getByRole('button', { name: 'Recording options' }).click();
  // Mid-take: the host leaves the guest's microphone out from now on; it is stamped on the running take.
  await expect(options.getByText(/removes it from this whole take/)).toBeVisible();
  await host.waitForTimeout(4000);
  const mic = options.getByRole('button', { name: `Record ${GUEST}'s microphone` });
  await mic.click();
  await expect(mic).toHaveAttribute('aria-pressed', 'false', { timeout: 15_000 });
  await expect.poll(() => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); const t=(s.recordingTakes||[]).slice(-1)[0]; print(JSON.stringify((t&&t.changes)||[]))`)).toContain('"source":"mic"');
  await host.keyboard.press('Escape');
  await host.waitForTimeout(6000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  const mine = (name: string, type: string) => tracks.filter((t) => t.name === name && t.type === type);
  // Camera out from the start and the mic left out mid-take: nothing of the guest's is in the take (whole-take rule).
  expect(mine(GUEST, 'video'), JSON.stringify(tracks)).toHaveLength(0);
  expect(mine(GUEST, 'audio'), JSON.stringify(tracks)).toHaveLength(0);
  expect(mine('E2E Test Host', 'video').length, JSON.stringify(tracks)).toBeGreaterThan(0);

  // Mix-minus: the guest hears the host at the host's program level, then at full level again.
  await openMorePanel(host, 'Mixer');
  const panel = host.getByTestId('mixer-panel');
  await expect(panel).toBeVisible({ timeout: 30_000 });
  const hostId = mongo(`print(String(db.users.findOne({email:"${E2E.email}"})._id))`);
  await panel.getByTestId(`mixer-row-${hostId}`).getByRole('slider', { name: /level$/ }).fill('50');
  await expect.poll(() => mongo(`print(((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).mix||{}).people||{})["${hostId}"]?.gain ?? 1)`), { timeout: 15_000 }).toBe('0.5');
  await expect.poll(() => volumes(guest), { timeout: 10_000 }).not.toContain(0.5);
  const minus = panel.getByTestId('mix-minus');
  await minus.click();
  await expect(minus).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => volumes(guest), { timeout: 30_000 }).toContain(0.5);
  await minus.click();
  await expect(minus).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => volumes(guest), { timeout: 30_000 }).not.toContain(0.5);
  await ctx.close();
});

/** Every chip of a row sits inside the row's card (owner bug: the third chip ran past the border). */
const chipsInside = (page: Page, rowId: string) => page.evaluate((id) => {
  const row = document.querySelector(`[data-testid="${id}"]`);
  if (!row) return false;
  const box = row.getBoundingClientRect();
  return [...row.querySelectorAll('button')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= box.left - 0.5 && r.right <= box.right + 0.5; });
}, rowId);

test('What\'s recorded lists only what each person is sending, and the chips fit the card on desktop and phone', async ({ page: host }) => {
  test.setTimeout(180_000);
  await host.setViewportSize({ width: 1440, height: 900 });
  await hostEntersStudio(host);
  const hostId = mongo(`print(String(db.users.findOne({email:"${E2E.email}"})._id))`);
  await host.getByRole('button', { name: 'Recording options' }).click();
  const row = host.getByRole('dialog', { name: 'Recording options' }).getByTestId(`record-row-${hostId}`);
  const camera = row.getByRole('button', { name: /'s camera$/ });
  await expect(camera).toBeVisible({ timeout: 30_000 });
  await expect(camera).toContainText('Camera');
  await expect(row.getByRole('button', { name: /'s microphone$/ })).toContainText('Microphone');
  // Nothing is shared, so no screen chip.
  await expect(row.getByRole('button', { name: /'s screen$/ })).toHaveCount(0);
  await expect(row.getByText('Screen', { exact: true })).toHaveCount(0);
  await expect(row.getByTestId('record-row-summary')).toHaveText('All recorded');
  // The UI audit measured the chips 13 px past the card at 1440 px, and the owner saw it on a phone.
  expect(await chipsInside(host, `record-row-${hostId}`)).toBe(true);
  await host.setViewportSize({ width: 390, height: 844 });
  await expect(row.getByRole('button', { name: /'s camera$/ })).toBeVisible();
  expect(await chipsInside(host, `record-row-${hostId}`)).toBe(true);
});
