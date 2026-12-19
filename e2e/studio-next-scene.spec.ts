import { test, expect, type Page } from './support/test';
import { E2E, guestJoins, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, SIGNED_OUT, signIn } from './support/helpers';
import { dropSetups, makeSetup } from './support/scenes';

/**
 * Studio Mode's lined-up scene is shared by the crew (backend utils/nextScene.ts):
 * the host lines up scene B, the producer sees "Next" on B with who lined it up
 * and presses Transition, B goes on air and the pick clears for both. A guest's
 * socket never receives the pick (no `next-scene` event, no `next` in its stage state).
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

async function openScenes(page: Page): Promise<void> {
  const tab = page.getByRole('tab', { name: 'Scenes' });
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
}

const sceneRow = (page: Page, name: string) => page.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: new RegExp(`^${name}`) });

/** Every socket.io frame the page receives, as text, so the test can prove what never arrived. */
function recordFrames(page: Page): string[] {
  const frames: string[] = [];
  page.on('websocket', (ws) => ws.on('framereceived', (f) => { if (typeof f.payload === 'string') frames.push(f.payload); }));
  return frames;
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('host lines up a scene, the producer sees it and transitions, the guest never hears of it', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E next scene', [scene('one', 'Opening', 'SCENE ONE'), scene('two', 'Interview', 'SCENE TWO')]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"one"}}})`);
    await hostEntersStudio(host);

    const pctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT });
    const producer = await pctx.newPage();
    await producerJoins(producer, producerLink());

    const { ctx: gctx, page: guest } = await newPerson(browser);
    const guestFrames = recordFrames(guest);
    await guestJoins(guest, 'Next Scene Guest');

    // Host: Studio Mode on, line up Interview.
    await openScenes(host);
    await host.getByRole('button', { name: /Studio Mode off/ }).click();
    await sceneRow(host, 'Interview').click();
    await expect(sceneRow(host, 'Interview')).toContainText('Next', { timeout: 15_000 });
    await expect(host.getByText('Lined up by you').first()).toBeVisible();
    expect(await liveScene()).toBe('one');

    // Producer (Studio Mode off, their own view setting) still sees the shared pick and who made it.
    await openScenes(producer);
    await expect(sceneRow(producer, 'Interview')).toContainText('Next', { timeout: 15_000 });
    await expect(producer.getByText(/^Lined up by (?!you)/).first()).toBeVisible();
    await producer.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: 'Transition' }).click();

    await expect.poll(liveScene, { timeout: 15_000 }).toBe('two');
    // Nothing is streamed or composed, so the scene picked is Ready, not On air (studio roles audit #3).
    await expect(sceneRow(producer, 'Interview')).toContainText('Ready', { timeout: 15_000 });
    await expect(sceneRow(producer, 'Interview')).not.toContainText('Next');
    await expect(sceneRow(host, 'Interview')).not.toContainText('Next', { timeout: 15_000 });

    // The guest saw the scene change, but never the pick.
    await guest.waitForTimeout(2_000);
    const seen = guestFrames.join('\n');
    expect(seen).toContain('stage-state');
    expect(seen).not.toContain('next-scene');
    expect(seen).not.toMatch(/"next":\{/);
    expect(seen).not.toContain('scene:next');

    await gctx.close();
    await pctx.close();
  } finally {
    dropSetups(since);
  }
});
