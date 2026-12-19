import { test, expect, type Page } from './support/test';
import { E2E, LIVEKIT_WS, SIGNED_OUT, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, signIn } from './support/helpers';
import { dropSetups, makeSetup, rendererToken, uploadFile } from './support/scenes';
import { cubeGlb } from './support/glb';

/**
 * Live code and 3D sources (tracker live-presentation-misc; backend
 * utils/liveSources.ts, frontend components/studio/liveSources). The host
 * adds a code source and a 3D source (a .glb uploaded like any scene file),
 * types code, picks the language and points at a line from the studio's
 * desk, turns the model and switches auto-rotate on. The studio's program,
 * the stream renderer (/egress, what LiveKit egress records) and a guest's
 * "What viewers see" (on air: a take recording the finished show) all show
 * the same code and view. After a reload the code typed live is still there
 * (kept with the session). A .gltf that points at a .bin is refused.
 *
 * The 3D picture needs WebGL in the browser (Chrome's GPU here); the shared
 * view is checked on the attributes every renderer draws from.
 */

const L = (id: string, name: string, props: Record<string, unknown>, at: Record<string, number>) => ({ id, type: 'widget', name, ...at, props });
const setRecordProgram = (on: boolean) => mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordProgram:${on}}})`);
const clearLive = () => mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$unset:{liveSources:1,recordProgram:1}})`);
const stored = (): Record<string, Record<string, unknown>> => JSON.parse(mongo(`print(JSON.stringify(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).liveSources || {}))`)) as Record<string, Record<string, unknown>>;

const code = (scope: Page, root = '') => scope.locator(`${root} [data-layer="code1"] [data-code-view]`.trim()).first();
const model = (scope: Page, root = '') => scope.locator(`${root} [data-layer="model1"] [data-model-view]`.trim()).first();
const TYPED = 'def greet(name):\n    return f"Hello {name}"\n\nprint(greet("Cue"))';

async function streamView(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
}

test.beforeEach(() => { resetSession(); clearLive(); });
test.afterAll(() => { resetSession(); clearLive(); });

test('host drives live code and a 3D model; the stream, a guest and a reload see the same', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  const since = Date.now();
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await signIn(host);
    // The 3D file: a .glb is kept, a .gltf pointing at another file is refused in plain words.
    const up = await uploadFile(host, { name: 'cube.glb', mimeType: 'model/gltf-binary', buffer: cubeGlb() }, '/api/setups/assets', 'model');
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const src = String(up.body.url);
    expect(src).toMatch(/^\/api\/setups\/assets\/m-[0-9a-f-]{36}\.glb$/);
    const outside = await uploadFile(host, { name: 'scene.gltf', mimeType: 'model/gltf+json', buffer: Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'scene.bin', byteLength: 4 }] })) }, '/api/setups/assets', 'model');
    expect(outside.status).toBe(400);
    expect(String(outside.body.message)).toContain('.glb');

    const setupId = await makeSetup(host, 'E2E live sources', [{ id: 'ls1', name: 'Demo', layers: [
      { id: 'bg', type: 'color', name: 'Back', x: 0, y: 0, w: 100, h: 100, props: { color: '#0A0A0A' } },
      L('code1', 'Snippet', { kind: 'code', code: 'console.log("start")', lang: 'javascript', theme: 'dark', size: 1.6 }, { x: 2, y: 4, w: 56, h: 70 }),
      L('model1', 'Cube', { kind: 'model', src, yaw: 30, pitch: 15, zoom: 1, background: '#00000000' }, { x: 60, y: 4, w: 38, h: 50 }),
      { id: 'grd', type: 'grid', name: 'Everyone', x: 60, y: 60, w: 38, h: 36, props: {} },
    ] }]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"ls1",at:Date.now()}}})`);

    await hostEntersStudio(host);
    await streamView(host);
    await expect(code(host)).toContainText('console.log("start")', { timeout: 60_000 });

    // The code desk: type, pick the language, point at line 2.
    await host.getByTestId('live-source-code1').click();
    const desk = host.getByTestId('code-desk');
    await desk.getByRole('textbox', { name: 'Code' }).fill(TYPED);
    await desk.getByRole('combobox', { name: 'Language' }).selectOption('python');
    await desk.getByRole('textbox', { name: 'Point at lines' }).fill('2');
    await desk.getByRole('textbox', { name: 'Point at lines' }).press('Enter');
    await expect(desk.getByRole('status')).toHaveText('Live for everyone', { timeout: 30_000 });
    await expect(code(host)).toContainText('return f"Hello {name}"', { timeout: 30_000 });
    await expect(code(host)).toHaveAttribute('data-lang', 'python');
    await expect(host.locator('[data-layer="code1"] [data-line="2"][data-hl]')).toHaveCount(1);
    await expect.poll(() => stored().code1?.text, { timeout: 30_000 }).toBe(TYPED);

    // The 3D desk: auto-rotate on, then zoom in.
    await host.getByTestId('live-source-model1').click();
    const mdesk = host.getByTestId('model-desk');
    await mdesk.getByRole('button', { name: 'Auto-rotate' }).click();
    await mdesk.getByRole('button', { name: 'Zoom in' }).click();
    await expect(model(host)).toHaveAttribute('data-spin', 'on', { timeout: 30_000 });
    await expect(model(host)).toHaveAttribute('data-zoom', '1.25');
    await expect(model(host)).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
    // Drag the model in the desk: the view the server holds turns.
    const stage = mdesk.locator('[data-model-view]');
    const box = await stage.boundingBox();
    if (!box) throw new Error('no 3D desk');
    await host.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
    await host.mouse.down();
    for (let i = 1; i <= 8; i++) await host.mouse.move(box.x + box.width * (0.6 - i * 0.03), box.y + box.height / 2);
    await host.mouse.up();
    await expect.poll(() => Number(stored().model1?.yaw), { timeout: 30_000 }).not.toBe(30);
    const yaw = String(Math.round(Number(stored().model1?.yaw)));
    await expect(model(host)).toHaveAttribute('data-yaw', yaw, { timeout: 30_000 });
    await host.screenshot({ path: test.info().outputPath('studio-live-sources.png') });

    // The stream renderer draws the same code, highlight and view.
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(code(egress)).toContainText('print(greet("Cue"))', { timeout: 60_000 });
    await expect(egress.locator('[data-layer="code1"] [data-line="2"][data-hl]')).toHaveCount(1);
    await expect(model(egress)).toHaveAttribute('data-yaw', yaw);
    await expect(model(egress)).toHaveAttribute('data-spin', 'on');
    await expect(model(egress)).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
    await egress.screenshot({ path: test.info().outputPath('stream-live-sources.png') });
    await rctx.close();

    // A guest on stage sees it through "What viewers see" while the finished show records.
    await guestJoins(guest, 'Code Guest');
    await bringOn(host, 'Code Guest');
    setRecordProgram(true);
    await host.getByRole('button', { name: /^Record$/ }).click();
    const toggle = guest.getByRole('button', { name: 'What viewers see' });
    await expect(toggle).toBeVisible({ timeout: 60_000 });
    await toggle.click();
    const viewer = guest.getByLabel('What viewers see', { exact: true });
    await expect(viewer.locator('[data-layer="code1"] [data-code-view]')).toContainText('return f"Hello {name}"', { timeout: 30_000 });
    await expect(viewer.locator('[data-layer="model1"] [data-model-view]')).toHaveAttribute('data-yaw', yaw);
    // A guest has no desk.
    await expect(guest.getByTestId('live-source-code1')).toHaveCount(0);
    // A change now reaches the guest too (one desk at a time: the code desk opens again).
    await host.getByTestId('live-source-code1').click();
    await desk.getByRole('textbox', { name: 'Point at lines' }).fill('4');
    await desk.getByRole('textbox', { name: 'Point at lines' }).press('Enter');
    await expect(viewer.locator('[data-layer="code1"] [data-line="4"][data-hl]')).toHaveCount(1, { timeout: 30_000 });
    await guest.screenshot({ path: test.info().outputPath('guest-live-sources.png') });
    await host.getByRole('button', { name: /^Stop/ }).first().click();
    await expect(toggle).toHaveCount(0, { timeout: 60_000 });

    // A reload keeps what was typed live: it is kept with the session.
    await host.reload();
    await host.getByRole('button', { name: /Enter studio/i }).click({ timeout: 120_000 }).catch(() => undefined);
    await streamView(host);
    await expect(code(host)).toContainText('print(greet("Cue"))', { timeout: 60_000 });
    await expect(host.locator('[data-layer="code1"] [data-line="4"][data-hl]')).toHaveCount(1);
    await expect(model(host)).toHaveAttribute('data-spin', 'on');
    await host.getByTestId('live-source-code1').click();
    await expect(host.getByTestId('code-desk').getByRole('textbox', { name: 'Code' })).toHaveValue(TYPED);
  } finally {
    await ctx.close();
    setRecordProgram(false);
    dropSetups(since);
  }
});
