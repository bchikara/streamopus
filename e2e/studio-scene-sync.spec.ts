import { test, expect, type Page } from './support/test';
import { E2E, guestLeavesGreenRoom, hostEntersStudio, mongo, resetSession, SIGNED_OUT, signIn } from './support/helpers';
import { dropSetups, makeSetup, rendererToken } from './support/scenes';

/**
 * Scene switching reaches everyone: the host switches and the producer and the
 * stream renderer follow; the producer switches and the host and the stream
 * follow. Each person is in their own browser context (their own sign-in).
 */

const L = (id: string, type: string, name: string, p: Record<string, unknown> = {}, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, ...at, props: p });
const scene = (id: string, name: string, text: string) => ({ id, name, layers: [
  L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
  L('label', 'text', 'Label', { text, size: 4, color: '#FFFFFF' }, { x: 5, y: 5, w: 60, h: 12 }),
] });
const liveScene = () => mongo(`print((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).live||{}).sceneId||"")`);

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

async function joinAs(page: Page, link: string, name: string): Promise<void> {
  await page.goto(link);
  await page.getByLabel('Your name').fill(name, { timeout: 120_000 });
  await page.getByRole('button', { name: /Join now/i }).click();
  await guestLeavesGreenRoom(page);
}

const label = (page: Page) => page.locator('[data-layer="label"]').filter({ visible: true }).first();

async function pickScene(page: Page, name: string): Promise<void> {
  const scenes = page.getByRole('tab', { name: 'Scenes' });
  if ((await scenes.getAttribute('aria-selected')) !== 'true') await scenes.click();
  await page.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
}

/** The studio opens on People; the stream's design is one click away. */
async function streamView(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('scene switches by host and by producer reach the other side and the stream', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E scene sync', [scene('one', 'Opening', 'SCENE ONE'), scene('two', 'Interview', 'SCENE TWO')]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"one"}}})`);
    await hostEntersStudio(host);
    await streamView(host);
    await expect(label(host)).toContainText('SCENE ONE', { timeout: 60_000 });

    const pctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT });
    const producer = await pctx.newPage();
    await joinAs(producer, producerLink(), 'Sync Producer');
    await streamView(producer);
    await expect(label(producer)).toContainText('SCENE ONE', { timeout: 60_000 });

    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent('ws://localhost:7880')}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(label(egress)).toContainText('SCENE ONE', { timeout: 60_000 });

    // Host switches.
    await pickScene(host, 'Interview');
    await expect.poll(liveScene, { timeout: 15_000 }).toBe('two');
    await expect(label(host)).toContainText('SCENE TWO', { timeout: 15_000 });
    await expect(label(producer)).toContainText('SCENE TWO', { timeout: 15_000 });
    await expect(label(egress)).toContainText('SCENE TWO', { timeout: 15_000 });

    // Producer switches back.
    await pickScene(producer, 'Opening');
    await expect.poll(liveScene, { timeout: 15_000 }).toBe('one');
    await expect(label(producer)).toContainText('SCENE ONE', { timeout: 15_000 });
    await expect(label(host)).toContainText('SCENE ONE', { timeout: 15_000 });
    await expect(label(egress)).toContainText('SCENE ONE', { timeout: 15_000 });

    await rctx.close();
    await pctx.close();
  } finally {
    dropSetups(since);
  }
});
