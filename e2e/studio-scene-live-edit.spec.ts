import { test, expect, type Page } from './support/test';
import { E2E, bringOn, guestLeavesGreenRoom, hostEntersStudio, LIVEKIT_WS, mongo, newPerson, resetSession, signIn, SIGNED_OUT } from './support/helpers';
import { dropSetups, makeSetup, rendererToken } from './support/scenes';

/**
 * A saved scene edit shows on stage at once (owner bug 2026-12-18; replaces
 * the off-air "Send to air" spec): the host is on stage with "Game night"
 * (a Logo), the finished show is recording (on air) and the Show panel had
 * switched the logo on. The host opens Edit from the Scenes panel, hides
 * Logo, and with no reload and no extra button the logo leaves the host's
 * Stream view, the guest's "What viewers see" and the stream renderer
 * (/egress). The editor says where its edits go. Backend:
 * services/stageState.ts onAirVersion, utils/showState.ts afterSceneEdit.
 */

const L = (id: string, type: string, name: string, p: Record<string, unknown>, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, ...at, props: p });
const GAME = { id: 'game', name: 'Game night', layers: [
  L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
  L('grid', 'grid', 'Everyone on stage', {}, { x: 30, y: 20, w: 65, h: 70 }),
  L('logo', 'text', 'Logo', { text: 'CUE LOGO', size: 4, color: '#C7F000' }, { x: 3, y: 3, w: 25, h: 10 }),
] };
const CHAT = { id: 'chat', name: 'Just chatting', layers: [L('words', 'text', 'Words', { text: 'CHATTING', size: 4, color: '#FFFFFF' })] };

const shotDir = process.env.SCENE_LIVE_SHOTS;
const shot = (page: Page, name: string) => page.screenshot({ path: shotDir ? `${shotDir}/${name}.png` : test.info().outputPath(`${name}.png`) });
/** The logo as each renderer draws it (a hidden layer is not drawn at all). */
const logo = (page: Page) => page.locator('[data-layer="logo"]').filter({ visible: true });

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('hiding the logo in the studio editor takes it off the stage, the guest view and the stream at once', async ({ page: host, browser }) => {
  test.setTimeout(480_000);
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E live edit', [GAME, CHAT]);
    // On air via the finished-show recording; the Show panel had put the logo on air (the switch the edit must win over).
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordProgram:true,live:{setupId:ObjectId("${setupId}"),sceneId:"game",at:Date.now()},show:{rev:1,layers:{logo:{on:true,at:Date.now()}}}}})`);

    await hostEntersStudio(host);
    await host.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
    await expect(logo(host).first()).toContainText('CUE LOGO', { timeout: 60_000 });

    // A guest on stage, watching "What viewers see" (shown while the finished show is being made).
    const g = await newPerson(browser);
    await g.page.goto(E2E.guestLink);
    await g.page.getByLabel('Your name').fill('Live Edit Guest', { timeout: 120_000 });
    await g.page.getByRole('button', { name: /Join now/i }).click();
    await guestLeavesGreenRoom(g.page);
    await bringOn(host, 'Live Edit Guest');
    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 60_000 });
    await g.page.getByRole('button', { name: 'What viewers see' }).click({ timeout: 60_000 });
    await expect(logo(g.page).first()).toContainText('CUE LOGO', { timeout: 60_000 });

    // The stream renderer.
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(logo(egress).first()).toContainText('CUE LOGO', { timeout: 60_000 });
    await shot(host, '01-host-stage-logo-on');

    // The host opens Edit from the Scenes panel; the editor says the edit goes out right away.
    await host.getByRole('tab', { name: 'Scenes' }).click();
    await host.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = host.getByRole('dialog', { name: 'Edit scene Game night' });
    await expect(editor).toBeVisible({ timeout: 60_000 });
    await expect(editor.getByTestId('studio-edit-where')).toHaveText('On air now. Changes go out right away.', { timeout: 30_000 });
    await expect(editor.getByRole('button', { name: /Send to air|Publish/ })).toHaveCount(0);

    // Hide Logo (its eye in Sources); saved, and gone everywhere within seconds, no reload.
    const reloads = { host: 0, guest: 0, egress: 0 };
    host.on('framenavigated', (f) => { if (f === host.mainFrame()) reloads.host++; });
    g.page.on('framenavigated', (f) => { if (f === g.page.mainFrame()) reloads.guest++; });
    egress.on('framenavigated', (f) => { if (f === egress.mainFrame()) reloads.egress++; });
    await editor.getByRole('region', { name: 'Sources' }).getByRole('button', { name: 'Hide Logo' }).click();
    await expect(editor.getByRole('banner').getByRole('status')).toHaveText(/Saved/, { timeout: 30_000 });
    await shot(host, '02-editor-logo-hidden');
    await expect(logo(egress)).toHaveCount(0, { timeout: 10_000 });
    await expect(logo(g.page)).toHaveCount(0, { timeout: 10_000 });
    expect(mongo(`print(JSON.stringify((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).show||{}).layers||{}))`)).not.toContain('logo');
    await shot(egress, '03-egress-logo-gone');
    await shot(g.page, '04-guest-viewers-see-logo-gone');

    // Back to the show: the host's own Stream view has no logo either.
    await editor.getByRole('button', { name: 'Back to the show', exact: true }).click();
    await expect(editor).toBeHidden();
    await host.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click();
    await expect(logo(host)).toHaveCount(0, { timeout: 10_000 });
    await shot(host, '05-host-stage-logo-gone');
    expect(reloads, 'no page reloaded').toEqual({ host: 0, guest: 0, egress: 0 });
    expect(mongo(`print(Boolean((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).live||{}).pinned))`)).toBe('false');

    await host.getByRole('button', { name: /^Stop/ }).first().click();
    await rctx.close();
    await g.ctx.close();
  } finally {
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:false},$unset:{recordProgram:1,show:1}})`);
    dropSetups(since);
  }
});
