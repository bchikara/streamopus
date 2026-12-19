import { test, expect, type Page } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, producerJoins, mongo, resetSession, SIGNED_OUT, signIn, LIVEKIT_WS } from './support/helpers';
import { API } from './support/editor';
import { dropSetups, layersOf, makeSetup, rendererToken } from './support/scenes';

/**
 * The Show panel (docs/research/STREAM_CONTROL_PANEL.md step 1): the host and
 * a producer on a phone run the show live. Each value must reach the studio
 * program and the stream renderer (the page LiveKit egress records) at once,
 * without "Send to air", and must never change the saved scene. A guest has
 * no panel and the server refuses a guest's request.
 *
 * Audit fixes (docs/audits/STUDIO_ROLES_AUDIT_2026-12-04.md #2, #6, #8, #9):
 * the panel opens on an on-air scene bar and a program monitor drawn like the
 * stream; a name banner per person on stage goes out with one press; saved
 * banners stay with the setup; on a 390 px phone the scene bar sits at the
 * bottom of the sheet, the tab row stays reachable and tile actions fold into
 * one button so name tags stay readable.
 */

const BRB_SCENE = { id: 'show2', name: 'Back soon', layers: [
  { id: 'bg2', type: 'color', name: 'Back', x: 0, y: 0, w: 100, h: 100, props: { color: '#202020' } },
  { id: 'brb', type: 'text', name: 'Back soon text', x: 20, y: 40, w: 60, h: 20, props: { text: 'BACK SOON', size: 4, color: '#FFFFFF' } },
] };

const L = (id: string, type: string, name: string, p: Record<string, unknown> = {}, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, ...at, props: p });
const showOf = (path: string) => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(JSON.stringify(s.show ? s.show.${path} : null))`);

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

const bearer = async (page: Page): Promise<Record<string, string>> => {
  const t = await page.evaluate(() => localStorage.getItem('token'));
  return t ? { Authorization: `Bearer ${t}` } : {};
};

/** The studio opens on People; the stream's design is one click away. */
async function streamView(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('host and a phone producer run the show live; the stream follows; guests cannot', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E show panel', [{ id: 'show1', name: 'Live', layers: [
      L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
      L('grid', 'grid', 'Everyone', { nameTags: true, layout: 'auto', fit: 'fill' }, { x: 5, y: 5, w: 90, h: 80 }),
      L('logo', 'text', 'Logo', { text: 'CUE LIVE', size: 3, color: '#FFFFFF' }, { x: 80, y: 2, w: 18, h: 8 }),
    ] }, BRB_SCENE]);
    const savedBefore = JSON.stringify(layersOf(setupId, 'show1'));
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"show1"}}})`);
    await hostEntersStudio(host);
    await streamView(host);
    const program = host.locator('[data-layer="logo"]').filter({ visible: true }).first().locator('xpath=ancestor::div[contains(@class,"aspect-video")][1]');
    await expect(program.locator('[data-layer="logo"]')).toContainText('CUE LIVE', { timeout: 60_000 });

    // The stream renderer, joined like egress.
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(egress.locator('[data-layer="logo"]')).toContainText('CUE LIVE', { timeout: 60_000 });

    // Host: the panel opens on the scene bar and a program monitor drawn like the stream.
    await host.getByRole('tab', { name: 'Show' }).click();
    const panel = host.getByRole('complementary').filter({ has: host.getByRole('heading', { name: 'Show' }) }).filter({ visible: true }).last();
    const monitor = panel.getByTestId('show-program');
    await expect(monitor.locator('[data-layer="logo"]')).toContainText('CUE LIVE', { timeout: 30_000 });
    await expect(panel.getByRole('heading', { name: 'Moment' })).toHaveText('Moment');
    await expect(panel.getByRole('heading', { name: 'Moment' })).toHaveAttribute('title', 'Hotkey: F');
    // The scene bar switches the scene: the stream and the monitor follow.
    const sceneBar = panel.getByRole('radiogroup', { name: 'Scenes' });
    await sceneBar.getByRole('radio', { name: 'Back soon' }).click();
    await expect(egress.locator('[data-layer="brb"]')).toContainText('BACK SOON', { timeout: 10_000 });
    await expect(monitor.locator('[data-layer="brb"]')).toContainText('BACK SOON');
    await expect(sceneBar.getByRole('radio', { name: 'Back soon' })).toHaveAttribute('aria-checked', 'true');
    await sceneBar.getByRole('radio', { name: 'Live' }).click();
    await expect(egress.locator('[data-layer="logo"]')).toContainText('CUE LIVE', { timeout: 10_000 });

    // A name banner for the person on stage: title set inline, one press, on the stream with their display name.
    await panel.getByRole('button', { name: "Edit E2E Test Host's title" }).click();
    await panel.getByLabel('Title for E2E Test Host').fill('Host, Cue Weekly');
    await panel.getByRole('button', { name: 'Save title' }).click();
    await expect(panel.getByRole('group', { name: 'On stage' })).toContainText('Host, Cue Weekly', { timeout: 10_000 });
    expect(showOf('titles')).toContain('Host, Cue Weekly');
    await panel.getByRole('button', { name: 'Show banner: E2E Test Host' }).click();
    await expect(egress.locator('[data-layer^="show-lt-"]')).toContainText('E2E Test Host', { timeout: 10_000 });
    await expect(egress.locator('[data-layer^="show-lt-"]')).toContainText('Host, Cue Weekly');
    await expect(monitor.locator('[data-layer^="show-lt-"]')).toContainText('E2E Test Host');
    await host.screenshot({ path: test.info().outputPath('host-show-panel.png') });
    await panel.getByRole('button', { name: 'Hide now' }).click();
    await expect(egress.locator('[data-layer^="show-lt-"]')).toHaveCount(0, { timeout: 16_000 });

    // Host: lower third for 5 s, on the program and the stream at once, then gone by itself.
    await panel.getByLabel('Name').fill('Ada Lovelace');
    await panel.getByLabel('Second line').fill('Guest');
    await panel.getByRole('radio', { name: '5s', exact: true }).click();
    await panel.getByRole('button', { name: 'Show', exact: true }).click();
    await expect(program.locator('[data-layer^="show-lt-"]')).toContainText('Ada Lovelace', { timeout: 10_000 });
    await expect(egress.locator('[data-layer^="show-lt-"]')).toContainText('Ada Lovelace', { timeout: 10_000 });
    expect(showOf('lowerThird.title')).toBe('"Ada Lovelace"');
    // Saved with the setup (validated by the server), and fired again from the list with one press.
    await panel.getByRole('button', { name: 'Save typed banner' }).click();
    const savedList = panel.getByRole('group', { name: 'Saved banners' });
    await expect(savedList.getByRole('button', { name: 'Ada Lovelace', exact: true })).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => mongo(`print(JSON.stringify(db.setups.findOne({_id:ObjectId("${setupId}")}).banners))`)).toBe('[{"title":"Ada Lovelace","subtitle":"Guest"}]');
    const bad = await host.request.put(`${API}/api/sessions/${E2E.sessionId}/show/banners`, { headers: await bearer(host), data: { banners: [{ title: '' }] } });
    expect(bad.status()).toBe(400);
    // Gone once its out animation (up to 5 s after it hides) has played.
    await expect(egress.locator('[data-layer^="show-lt-"]')).toHaveCount(0, { timeout: 16_000 });
    await expect(program.locator('[data-layer^="show-lt-"]')).toHaveCount(0);
    // No "Send to air" prompt, and the saved scene is untouched.
    await expect(host.getByRole('button', { name: 'Send to air' })).toHaveCount(0);
    expect(JSON.stringify(layersOf(setupId, 'show1'))).toBe(savedBefore);

    // Producer on a phone: the Show tab is there and big enough to tap.
    const pctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: SIGNED_OUT });
    const producer = await pctx.newPage();
    await producerJoins(producer, producerLink());
    await streamView(producer);
    await producer.getByRole('tab', { name: 'Show' }).click();
    const ppanel = producer.getByRole('complementary').filter({ has: producer.getByRole('heading', { name: 'Show' }) });
    const fire = ppanel.getByRole('button', { name: 'Fire' });
    await ppanel.getByLabel('Moment text').fill('BOSS DOWN');
    const box = await fire.boundingBox();
    expect(box && box.height >= 52).toBe(true);
    await fire.tap();
    await expect(egress.locator('[data-layer^="show-moment-"]')).toContainText(/BOSS DOWN/i, { timeout: 10_000 });
    await expect(program.locator('[data-layer^="show-moment-"]')).toContainText(/BOSS DOWN/i);
    await expect(egress.locator('[data-layer^="show-moment-"]')).toHaveCount(0, { timeout: 15_000 });

    // Countdown and goal are folded below the graphics.
    await ppanel.getByRole('button', { name: /Countdown and goal/ }).tap();
    // Countdown: 2 minutes, start, pause, reset.
    await ppanel.getByLabel('Minutes').fill('2');
    await ppanel.getByRole('button', { name: 'Start', exact: true }).tap();
    await expect(egress.locator('[data-layer="show-countdown"]')).toContainText(/0[12]:\d\d/, { timeout: 10_000 });
    expect(showOf('countdown.phase')).toBe('"running"');
    // The Countdown card's own Pause (the Alerts card has one too).
    await ppanel.getByRole('region', { name: 'Countdown', exact: true }).getByRole('button', { name: 'Pause' }).tap();
    await expect.poll(() => showOf('countdown.phase')).toBe('"paused"');
    const frozen = await egress.locator('[data-layer="show-countdown"]').innerText();
    await egress.waitForTimeout(2_000);
    expect(await egress.locator('[data-layer="show-countdown"]').innerText()).toBe(frozen);
    await ppanel.getByRole('button', { name: 'Reset' }).tap();
    await expect(egress.locator('[data-layer="show-countdown"]')).toHaveCount(0, { timeout: 10_000 });

    // Goal and ticker from the phone.
    await ppanel.getByRole('switch', { name: 'Goal on air' }).tap();
    await ppanel.getByRole('button', { name: 'Goal plus one' }).tap();
    await expect(egress.locator('[data-layer="show-goal"]')).toContainText('1 / 100', { timeout: 10_000 });
    await ppanel.getByLabel('Ticker text').fill('Next up: Q&A');
    await ppanel.getByRole('switch', { name: 'Ticker on air' }).tap();
    await expect(egress.locator('[data-layer="show-ticker"]')).toContainText('Next up: Q&A', { timeout: 10_000 });

    // Clean feed with the host's G key: overlays leave the stream, people stay.
    await host.locator('body').click({ position: { x: 5, y: 5 } });
    await host.keyboard.press('g');
    await expect.poll(() => showOf('clean')).toBe('true');
    await expect(egress.locator('[data-layer="logo"]')).not.toBeVisible({ timeout: 10_000 });
    await expect(egress.locator('[data-layer="show-goal"]')).toHaveCount(0);
    await expect(egress.locator('[data-layer="grid"]')).toBeVisible();
    await expect(ppanel.getByRole('switch', { name: 'Clean feed' })).toHaveAttribute('aria-checked', 'true');
    await host.keyboard.press('g');
    await expect(egress.locator('[data-layer="logo"]')).toBeVisible({ timeout: 10_000 });
    expect(JSON.stringify(layersOf(setupId, 'show1'))).toBe(savedBefore);
    await egress.screenshot({ path: test.info().outputPath('egress-show.png') });
    await producer.screenshot({ path: test.info().outputPath('producer-phone-show.png') });

    // A guest has no Show tab, and the server refuses a guest's action.
    const gctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT });
    const guest = await gctx.newPage();
    const frames: string[] = [];
    guest.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(String(f.payload))));
    await guestJoins(guest, 'Show Guest');
    await expect(guest.getByRole('tab', { name: 'Show' })).toHaveCount(0);
    const r = await guest.request.post(`${API}/api/sessions/${E2E.sessionId}/show`, { headers: await bearer(guest), data: { type: 'clean', on: true } });
    expect(r.status()).toBe(403);
    expect(showOf('clean')).toBe('false');
    // A guest may set only their own banner title, and never the saved banners.
    const guestId = mongo(`print(String(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).crew.find(c=>c.role==="guest").userId))`);
    const hostId = mongo(`print(String(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).userId))`);
    const own = await guest.request.post(`${API}/api/sessions/${E2E.sessionId}/show`, { headers: await bearer(guest), data: { type: 'title', userId: guestId, title: 'Author' } });
    expect(own.status()).toBe(200);
    // Titles are the crew's prepared text: a guest's answers carry none, the host's carry them.
    expect(JSON.stringify((await own.json()).show.titles ?? {})).toBe('{}');
    const guestRead = await (await guest.request.get(`${API}/api/sessions/${E2E.sessionId}/show`, { headers: await bearer(guest) })).json();
    expect(JSON.stringify(guestRead.show.titles ?? {})).toBe('{}');
    const hostRead = await (await host.request.get(`${API}/api/sessions/${E2E.sessionId}/show`, { headers: await bearer(host) })).json();
    expect(hostRead.show.titles[guestId]).toBe('Author');
    // The guest's stage state over the socket carries no titles and no saved banner list either.
    expect(frames.some((f) => f.includes('"stage-state"'))).toBe(true);
    expect(frames.some((f) => f.includes('Host, Cue Weekly') || f.includes('"banners"') || f.includes('"titles":{"'))).toBe(false);
    const other = await guest.request.post(`${API}/api/sessions/${E2E.sessionId}/show`, { headers: await bearer(guest), data: { type: 'title', userId: hostId, title: 'Nope' } });
    expect(other.status()).toBe(403);
    const gb = await guest.request.put(`${API}/api/sessions/${E2E.sessionId}/show/banners`, { headers: await bearer(guest), data: { banners: [] } });
    expect(gb.status()).toBe(403);

    await gctx.close();
    await pctx.close();
    await rctx.close();
  } finally {
    resetSession();
    dropSetups(since);
  }
});

test('a producer on a 390 px phone: tile actions fold, the scene bar sits under the thumb, a guest banner goes out', async ({ page: host, browser }) => {
  test.setTimeout(360_000);
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E phone producer', [{ id: 'show1', name: 'Live', layers: [
      L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
      L('grid', 'grid', 'Everyone', { nameTags: true, layout: 'auto', fit: 'fill' }, { x: 5, y: 5, w: 90, h: 80 }),
    ] }, BRB_SCENE]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"show1"}}})`);
    await hostEntersStudio(host);
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(egress.locator('[data-layer="grid"]')).toBeVisible({ timeout: 60_000 });

    const gctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, storageState: SIGNED_OUT });
    const guest = await gctx.newPage();
    await guestJoins(guest, 'Phone Guest');
    await bringOn(host, 'Phone Guest');

    const pctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: SIGNED_OUT });
    const producer = await pctx.newPage();
    await producerJoins(producer, producerLink());

    // The guest's tile: one Actions button, and the name tag is what sits at its own centre (nothing covers it).
    const actions = producer.getByRole('button', { name: 'Actions for Phone Guest' });
    await expect(actions).toBeVisible({ timeout: 60_000 });
    // The real cause of the old 1-in-3 failure (studio leftovers #9): getByText matched the camera-off
    // placeholder's name, drawn until the guest's video arrives and then removed, so the check sometimes
    // measured a node that had just gone (a zero-size box). Measure the name tag itself, once the video is in.
    const tile = producer.locator('.group').filter({ has: producer.getByRole('button', { name: 'Actions for Phone Guest' }) }).first();
    await expect(tile.locator('video')).toBeVisible({ timeout: 60_000 });
    const tag = tile.getByTestId('tile-name');
    await expect(tag).toHaveText('Phone Guest');
    // The producer's own sign-in notice ("Sign in successful! Redirecting...") sits over the bottom tile for a few
    // seconds after joining by link; measure once it has gone, so the check is about the tile, not the toast.
    await expect(producer.getByRole('button', { name: 'Close notification' })).toHaveCount(0, { timeout: 20_000 });
    const covered = await tag.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (hit && (el.contains(hit) || hit.contains(el))) return null;
      return `${JSON.stringify(r)} under ${hit ? hit.outerHTML.slice(0, 400) : 'nothing'} / parent ${hit?.parentElement?.outerHTML.slice(0, 300) ?? ''}`;
    });
    expect(covered, 'name tag covered').toBeNull();
    await expect(producer.getByRole('button', { name: 'Talk', exact: true }).filter({ visible: true })).toHaveCount(0);
    await producer.screenshot({ path: test.info().outputPath('producer-phone-tiles.png') });
    await actions.tap();
    const overlay = producer.getByRole('group', { name: 'Actions for Phone Guest' });
    await expect(overlay.getByRole('button', { name: /Talk/ })).toBeVisible();
    await overlay.getByRole('button', { name: 'Close actions' }).tap();
    await expect(overlay).toHaveCount(0);

    // The Show sheet starts under the tab row, and its scene bar sits at the bottom.
    await producer.getByRole('tab', { name: 'Show' }).tap();
    const ppanel = producer.getByRole('complementary').filter({ has: producer.getByRole('heading', { name: 'Show' }) });
    await expect(ppanel).toBeVisible();
    const tabs = await producer.getByRole('tablist', { name: 'Studio panels' }).boundingBox();
    const sheet = await ppanel.boundingBox();
    expect(Boolean(tabs && sheet && sheet.y >= tabs.y + tabs.height)).toBe(true);
    const bar = ppanel.getByRole('radiogroup', { name: 'Scenes' });
    const barBox = await bar.boundingBox();
    expect(Boolean(barBox && sheet && barBox.y + barBox.height > sheet.y + sheet.height - 160)).toBe(true);
    await producer.screenshot({ path: test.info().outputPath('producer-phone-show.png') });
    await bar.getByRole('radio', { name: 'Back soon' }).tap();
    await expect(egress.locator('[data-layer="brb"]')).toContainText('BACK SOON', { timeout: 10_000 });
    await bar.getByRole('radio', { name: 'Live' }).tap();
    await expect(egress.locator('[data-layer="grid"]')).toBeVisible({ timeout: 10_000 });

    // One press puts the guest's name banner on the stream; another tab is one tap away with the sheet open.
    await ppanel.getByRole('button', { name: 'Show banner: Phone Guest' }).tap();
    await expect(egress.locator('[data-layer^="show-lt-"]')).toContainText('Phone Guest', { timeout: 10_000 });
    await producer.getByRole('tab', { name: 'People' }).tap();
    await expect(producer.getByRole('complementary').filter({ has: producer.getByRole('heading', { name: 'People' }) })).toBeVisible();

    await gctx.close();
    await pctx.close();
    await rctx.close();
  } finally {
    resetSession();
    dropSetups(since);
  }
});
