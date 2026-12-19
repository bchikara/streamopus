import { test, expect, type Page } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, signIn } from './support/helpers';
import { dropSetups, makeSetup } from './support/scenes';

/**
 * Tracker studio-viewer-view. A guest's optional "What viewers see" (Ecamm
 * Interview Mode): off by default, offered only while a composed program goes
 * out (here: a take that records the finished show), and draws the on-air
 * scene from the renderer's room metadata. A producer's Stream view draws the
 * host's scene sources (audit bug 6) from the host's `src:` tracks.
 */

const setRecordProgram = (on: boolean) => mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordProgram:${on}}})`);
const L = (id: string, type: string, name: string, props: Record<string, unknown>, at: Record<string, number> = {}) => ({ id, type, name, x: 5, y: 5, w: 40, h: 20, ...at, props });
const viewerToggle = (page: Page) => page.getByRole('button', { name: 'What viewers see' });
const viewerView = (page: Page) => page.getByLabel('What viewers see', { exact: true });

/** The host's call camera, so the scene's camera layer is a real source on the host's machine. */
const hostCamera = (host: Page) => host.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'videoinput')?.deviceId ?? '');

/** A video element inside `scope` with a live picture track. */
const hasLivePicture = (page: Page, selector: string) => page.locator(selector).first().evaluate((v) => {
  const s = (v as HTMLVideoElement).srcObject as MediaStream | null;
  return Boolean(s && s.getVideoTracks().some((t) => t.readyState === 'live'));
});

test.beforeEach(() => { resetSession(); setRecordProgram(false); });
test.afterAll(() => { resetSession(); setRecordProgram(false); });

test('guest: What viewers see is offered only on air, off by default, and draws the scene', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  const since = Date.now();
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E viewer view', [{ id: 'vv1', name: 'Show', layers: [
      L('lbl', 'text', 'Viewer label', { text: 'E2E on the stream' }),
      L('grd', 'grid', 'Everyone', {}, { x: 0, y: 30, w: 100, h: 70 }),
    ] }]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"vv1"}}})`);
    await hostEntersStudio(host);
    await guestJoins(guest, 'Viewer Guest');
    await bringOn(host, 'Viewer Guest');
    // After a take the guest's line says Safe to close until the next take (upload progress), else Not recording.
    await expect(guest.getByText('Not recording').or(guest.getByText(/Safe to close/)).first()).toBeVisible({ timeout: 60_000 });

    // Nothing composed goes out: plain tiles, no switch.
    await expect(viewerToggle(guest)).toHaveCount(0);

    // A plain take is not on air either.
    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(host.getByText(/Recording · \d+:\d\d/)).toBeVisible({ timeout: 30_000 });
    await expect(guest.getByTestId('recording-notice').getByText('You’re being recorded', { exact: true })).toBeVisible({ timeout: 30_000 });
    await guest.waitForTimeout(3_000);
    await expect(viewerToggle(guest)).toHaveCount(0);
    await host.getByRole('button', { name: /^Stop/ }).first().click();
    // After a take the guest's line says Safe to close until the next take (upload progress), else Not recording.
    await expect(guest.getByText('Not recording').or(guest.getByText(/Safe to close/)).first()).toBeVisible({ timeout: 60_000 });

    // Recording the finished show puts the scene on air: the switch appears, still off.
    setRecordProgram(true);
    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(viewerToggle(guest)).toBeVisible({ timeout: 60_000 });
    await expect(viewerToggle(guest)).toHaveAttribute('aria-pressed', 'false');
    await expect(viewerView(guest)).toHaveCount(0);

    await viewerToggle(guest).click();
    await expect(viewerToggle(guest)).toHaveAttribute('aria-pressed', 'true');
    await expect(viewerView(guest).locator('[data-layer="lbl"]')).toContainText('E2E on the stream', { timeout: 30_000 });
    // Silent: nothing inside plays sound.
    expect(await viewerView(guest).evaluate((root) => Array.from(root.querySelectorAll('audio, video')).every((m) => (m as HTMLMediaElement).muted))).toBe(true);
    await guest.screenshot({ path: test.info().outputPath('guest-viewer-view.png') });

    // Off again: plain tiles back.
    await viewerToggle(guest).click();
    await expect(viewerView(guest)).toHaveCount(0);

    // The take ends: the switch goes away.
    await host.getByRole('button', { name: /^Stop/ }).first().click();
    await expect(viewerToggle(guest)).toHaveCount(0, { timeout: 60_000 });
  } finally {
    await ctx.close();
    dropSetups(since);
  }
});

test('producer: the Stream view draws the host’s scene camera source', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  const since = Date.now();
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  const { ctx, page: producer } = await newPerson(browser);
  try {
    await hostEntersStudio(host);
    const deviceId = await hostCamera(host);
    expect(deviceId).not.toBe('');
    const setupId = await makeSetup(host, 'E2E producer sources', [{ id: 'ps1', name: 'Two cams', layers: [
      L('cam', 'camera', 'Host extra cam', { deviceId }, { x: 50, y: 50, w: 45, h: 45 }),
      L('grd', 'grid', 'Everyone', {}, { x: 0, y: 0, w: 50, h: 50 }),
    ] }]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"ps1"}}})`);
    await host.reload();
    await host.getByRole('button', { name: /Enter studio/i }).click({ timeout: 120_000 }).catch(() => undefined);
    await expect(host.getByText(/(Ready|On air) · Two cams/)).toBeVisible({ timeout: 120_000 });

    // The host draws its own source.
    await host.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click();
    await expect.poll(() => hasLivePicture(host, '[data-layer="cam"] video'), { timeout: 60_000 }).toBe(true);

    await producerJoins(producer, `/join/${token}`);
    await producer.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
    // The producer has no such camera: the picture is the host's published src: track.
    await expect.poll(() => hasLivePicture(producer, '[data-layer="cam"] video'), { timeout: 60_000 }).toBe(true);
    await producer.screenshot({ path: test.info().outputPath('producer-stream-view.png') });
  } finally {
    await ctx.close();
    dropSetups(since);
  }
});
