import { test, expect, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, SIGNED_OUT, signIn } from './support/helpers';
import { API } from './support/editor';
import { dropSetups, makeSetup, scenesOf } from './support/scenes';

/**
 * Overlay link (tracker show-overlay-link): a setup's graphics as a secret
 * OBS / Streamlabs Desktop browser source. The page works signed out, shows
 * only graphics (no people, cameras or backgrounds) on a transparent page,
 * follows the Show panel and setup edits live, and a regenerated or turned-off
 * link stops working at once (404, page goes blank).
 */

const L = (id: string, type: string, name: string, p: Record<string, unknown> = {}, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, ...at, props: p });

const auth = async (page: Page): Promise<Record<string, string>> => {
  const t = await page.evaluate(() => localStorage.getItem('token'));
  return t ? { Authorization: `Bearer ${t}` } : {};
};

const tokenOf = (url: string): string => url.split('/overlay/')[1].split('?')[0];

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('overlay link: graphics only, transparent, live from the Show panel, revocable', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E overlay link', [{ id: 'ov1', name: 'Live', layers: [
      L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
      L('grid', 'grid', 'Everyone', { nameTags: true, layout: 'auto', fit: 'fill' }, { x: 5, y: 5, w: 90, h: 80 }),
      L('logo', 'text', 'Logo', { text: 'CUE LIVE', size: 3, color: '#FFFFFF', background: '#00000000' }, { x: 80, y: 2, w: 18, h: 8 }),
    ] }]);

    // Make the link from the setup's Overlay link tab.
    await host.goto(`/dashboard/setups?setup=${setupId}&mode=overlay`);
    const panel = host.getByTestId('overlay-link-panel');
    await panel.getByRole('button', { name: 'Get overlay link' }).click();
    const field = panel.getByTestId('overlay-url');
    await expect(field).toContainText('••••');
    await expect(panel).toContainText('width 1920, height 1080');
    const url = (await field.getAttribute('data-url')) ?? '';
    expect(url).toMatch(/\/overlay\/[A-Za-z0-9_-]{43}$/);
    const token = tokenOf(url);
    expect(mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).overlayHash === "${token}")`)).toBe('false');

    // Open it signed out, at OBS's 1920x1080.
    const octx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1920, height: 1080 }, storageState: SIGNED_OUT });
    const overlay = await octx.newPage();
    await overlay.goto(new URL(url).pathname);
    await expect(overlay.getByTestId('overlay-page')).toHaveAttribute('data-overlay-state', 'on', { timeout: 30_000 });
    await expect(overlay.locator('[data-layer="logo"]')).toContainText('CUE LIVE', { timeout: 30_000 });
    await expect(overlay.locator('[data-layer="bg"]')).toHaveCount(0);
    await expect(overlay.locator('[data-layer="grid"]')).toHaveCount(0);
    const bg = await overlay.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor]);
    expect(bg.every((c) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent')).toBe(true);

    // Live: the host runs the show with this setup; the ticker from the Show panel appears on the overlay.
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"ov1"}}})`);
    await hostEntersStudio(host);
    await host.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
    await host.getByRole('tab', { name: 'Show' }).click();
    const show = host.getByRole('complementary').filter({ has: host.getByRole('heading', { name: 'Show' }) }).filter({ visible: true }).last();
    await show.getByLabel('Ticker text').fill('Next up: ranked games');
    await show.getByRole('switch', { name: 'Ticker on air' }).click();
    await expect(overlay.locator('[data-layer="show-ticker"]')).toContainText('Next up: ranked games', { timeout: 15_000 });
    await expect(overlay.getByTestId('overlay-page')).toHaveAttribute('data-overlay-live', 'live');
    await show.getByLabel('Ticker text').fill('Giveaway at 9');
    await show.getByRole('button', { name: 'Update on air' }).click();
    await expect(overlay.locator('[data-layer="show-ticker"]')).toContainText('Giveaway at 9', { timeout: 15_000 });

    // Editing the text layer in the setup reaches the overlay without a reload.
    const scenes = scenesOf(setupId).map((s) => ({ ...s, layers: s.layers.map((l) => (l.id === 'logo' ? { ...l, props: { ...l.props, text: 'CUE TONIGHT' } } : l)) }));
    const put = await host.request.put(`${API}/api/setups/${setupId}`, { headers: await auth(host), data: { scenes, force: true } });
    expect(put.status()).toBe(200);
    await expect(overlay.locator('[data-layer="logo"]')).toContainText('CUE TONIGHT', { timeout: 15_000 });

    // Regenerate from the setup page: the old link is 404 and its page goes blank.
    await host.goto(`/dashboard/setups?setup=${setupId}&mode=overlay`);
    await panel.getByRole('button', { name: 'Regenerate' }).click();
    await panel.getByRole('button', { name: 'Make new link' }).click();
    await expect(field).not.toHaveAttribute('data-url', url, { timeout: 10_000 });
    const fresh = (await field.getAttribute('data-url')) ?? '';
    expect((await overlay.request.get(`${API}/api/overlay/${token}`)).status()).toBe(404);
    await expect(overlay.getByTestId('overlay-page')).toHaveAttribute('data-overlay-state', 'gone', { timeout: 20_000 });
    await expect(overlay.locator('[data-layer]')).toHaveCount(0);
    expect((await overlay.request.get(`${API}/api/overlay/${tokenOf(fresh)}`)).status()).toBe(200);

    // Turn off: the new link is 404 too, and nothing is drawn.
    await panel.getByRole('button', { name: 'Turn off' }).click();
    await expect(panel.getByRole('button', { name: 'Get overlay link' })).toBeVisible();
    expect((await overlay.request.get(`${API}/api/overlay/${tokenOf(fresh)}`)).status()).toBe(404);
    await overlay.goto(new URL(fresh).pathname);
    await expect(overlay.getByTestId('overlay-page')).toHaveAttribute('data-overlay-state', 'gone', { timeout: 20_000 });
    // A made-up secret is the same 404.
    expect((await overlay.request.get(`${API}/api/overlay/${'a'.repeat(43)}`)).status()).toBe(404);
    await octx.close();
  } finally {
    dropSetups(since);
  }
});
