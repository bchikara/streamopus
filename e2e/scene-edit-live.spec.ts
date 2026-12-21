import { test, expect, type Page } from './support/test';
import { E2E, hostEntersStudio, LIVEKIT_WS, mongo, resetSession, savedTracks, signIn, SIGNED_OUT } from './support/helpers';
import { dropSetups, makeSetup, rendererToken, uploadFile } from './support/scenes';

/**
 * Owner bug 2026-12-20 (P0): editing a scene while the show runs reloaded things on stage, camera and
 * screen went black or flashed and sources restarted. A scene edit must change layout and props in
 * place: every <video> keeps its element and its MediaStream, no iframe reloads, the program camera
 * never shows a dark frame, no socket or LiveKit connection is made again, the session keeps running
 * and the take is saved. Measured on the host's Stream view and on the stream renderer (/egress)
 * across moves, a layout change, add/remove/reword a source, a scene switch and back, and an edit
 * made in the studio's own scene editor (which used to open the host's camera a second time).
 */

const L = (id: string, type: string, name: string, p: Record<string, unknown>, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, visible: true, ...at, props: p });
type Lay = ReturnType<typeof L>;
type Scn = { id: string; name: string; layers: Lay[]; transition?: Record<string, unknown> };

interface Watch { added: number; removed: number; emptied: number; swaps: number; frameLoads: number; framesAdded: number; framesRemoved: number; dark: number; ticks: number; missing: number; notes: string[] }

/** Watches every video and iframe outside dialogs: element churn, reloads, stream swaps, and the program camera's frames. */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w: Watch = { added: 0, removed: 0, emptied: 0, swaps: 0, frameLoads: 0, framesAdded: 0, framesRemoved: 0, dark: 0, ticks: 0, missing: 0, notes: [] };
    (window as unknown as { cueSceneWatch: Watch }).cueSceneWatch = w;
    // The scene editor (a dialog) and Studio Mode's previews of the lined-up scene draw their own copies; the program is what is watched.
    const OWN = '[role="dialog"], [aria-label="Preview"], [aria-label="Next scene preview"]';
    const outside = (el: Element) => !el.closest(OWN);
    const src = new WeakMap<HTMLVideoElement, unknown>();
    const seen = new WeakSet<Element>();
    const adopt = (el: Element, fresh: boolean) => {
      if (seen.has(el) || !outside(el)) return;
      seen.add(el);
      if (el instanceof HTMLVideoElement) {
        if (fresh) { w.added += 1; w.notes.push(`video+ ${el.closest('[data-layer]')?.getAttribute('data-layer') ?? '?'} in ${el.closest('[aria-label]')?.getAttribute('aria-label') ?? 'page'}`); }
        src.set(el, el.srcObject);
        el.addEventListener('emptied', () => { w.emptied += 1; w.notes.push(`emptied ${el.closest('[data-layer]')?.getAttribute('data-layer') ?? '?'}`); });
      } else if (el instanceof HTMLIFrameElement) {
        if (fresh) { w.framesAdded += 1; w.notes.push(`iframe+ ${el.title}`); }
        el.addEventListener('load', () => { w.frameLoads += 1; w.notes.push(`iframe load ${el.title}`); });
      }
    };
    document.querySelectorAll('video, iframe').forEach((el) => adopt(el, false));
    new MutationObserver((list) => {
      for (const m of list) {
        m.addedNodes.forEach((n) => { if (n instanceof Element) [n, ...Array.from(n.querySelectorAll('video, iframe'))].filter((e) => e.matches('video, iframe')).forEach((e) => adopt(e, true)); });
        m.removedNodes.forEach((n) => {
          if (!(n instanceof Element) || n.closest(OWN) || n.matches(OWN)) return;
          // A node React only moved is back in the page by now: that is not a removal.
          const gone = [n, ...Array.from(n.querySelectorAll('video, iframe'))].filter((e) => e.matches('video, iframe') && seen.has(e) && !e.isConnected);
          for (const e of gone) { if (e instanceof HTMLVideoElement) w.removed += 1; else w.framesRemoved += 1; w.notes.push(`${e.tagName.toLowerCase()}- `); }
        });
      }
    }).observe(document.body, { childList: true, subtree: true });
    const canvas = document.createElement('canvas');
    canvas.width = 16; canvas.height = 16;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const tick = () => {
      document.querySelectorAll('video').forEach((v) => {
        if (!seen.has(v) || !src.has(v)) return;
        if (src.get(v) !== v.srcObject) { w.swaps += 1; w.notes.push(`srcObject swap ${v.closest('[data-layer]')?.getAttribute('data-layer') ?? '?'}`); src.set(v, v.srcObject); }
      });
      // The program's people grid (the host's camera through LiveKit): present, playing and not dark on every frame.
      const cam = Array.from(document.querySelectorAll<HTMLVideoElement>('[data-layer="grid"] video, [data-layer="grid2"] video')).find(outside);
      w.ticks += 1;
      if (!cam) w.missing += 1;
      else if (ctx && cam.videoWidth > 0) {
        ctx.drawImage(cam, 0, 0, 16, 16);
        const d = ctx.getImageData(0, 0, 16, 16).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
        if (sum / (d.length / 4) < 30) w.dark += 1;
      } else w.dark += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

const read = (page: Page) => page.evaluate(() => (window as unknown as { cueSceneWatch: Watch }).cueSceneWatch);

/** PUT /api/sessions/:id/scenes as the host: exactly what the studio scene editor's autosave sends. */
async function save(page: Page, scenes: Scn[]): Promise<void> {
  const status = await page.evaluate(async ({ api, id, scenes }) => {
    const token = localStorage.getItem('token');
    const r = await fetch(`${api}/api/sessions/${id}/scenes`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ scenes }) });
    return r.status;
  }, { api: process.env.E2E_API_URL ?? '', id: E2E.sessionId, scenes });
  expect(status).toBe(200);
}

const at = (page: Page, layer: string) => page.locator(`[data-layer="${layer}"]`).filter({ visible: true }).first();
const leftOf = (page: Page, layer: string) => at(page, layer).evaluate((el) => (el as HTMLElement).style.left);

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('scene edits while recording change the stage in place: no reloads, no black frames, take saved', async ({ page: host, browser }) => {
  test.setTimeout(600_000);
  const since = Date.now();
  try {
    await signIn(host);
    // The fake camera's id on this origin, for a Video capture source on the same camera as the call (the reuse path).
    const camId = await host.evaluate(async () => {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      s.getTracks().forEach((t) => t.stop());
      return (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'videoinput')?.deviceId ?? '';
    });
    expect(camId).not.toBe('');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHElEQVR4nGP4z8BAEmIY1TCqYVTDqIZRDcMHAwBG8ft/w8ldhQAAAABJRU5ErkJggg==', 'base64');
    const up = await uploadFile(host, { name: 'dot.png', mimeType: 'image/png', buffer: png });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const imgSrc = String(up.body.url);

    const MAIN: Scn = { id: 'main', name: 'Main', transition: { type: 'cut', ms: 0, src: '', cutAt: 0 }, layers: [
      L('bg', 'color', 'Back', { color: '#202020' }, { x: 0, y: 0, w: 100, h: 100 }),
      L('grid', 'grid', 'Everyone on stage', { layout: 'auto' }, { x: 2, y: 2, w: 55, h: 70 }),
      L('scr', 'screen', 'Screen share', { fit: 'contain' }, { x: 60, y: 2, w: 38, h: 40 }),
      L('cam', 'camera', 'Cam', { deviceId: camId, device: 'Fake camera' }, { x: 60, y: 45, w: 20, h: 20 }),
      L('img', 'image', 'Logo', { src: imgSrc, fit: 'contain' }, { x: 82, y: 45, w: 10, h: 10 }),
      L('web', 'web', 'Browser', { url: 'https://example.com/' }, { x: 60, y: 70, w: 38, h: 25 }),
      L('title', 'text', 'Title', { text: 'LIVE EDIT', size: 3, color: '#FFFFFF' }, { x: 2, y: 80, w: 50, h: 10 }),
    ] };
    const ALT: Scn = { id: 'alt', name: 'Alt', transition: { type: 'cut', ms: 0, src: '', cutAt: 0 }, layers: [
      L('bg2', 'color', 'Back', { color: '#202020' }, { x: 0, y: 0, w: 100, h: 100 }),
      // Other layer ids, the same people, screen, camera and page: the stage keeps those elements across the cut.
      L('note', 'text', 'Note', { text: 'ALT SCENE', size: 3, color: '#FFFFFF' }, { x: 2, y: 80, w: 50, h: 10 }),
      L('grid2', 'grid', 'Everyone on stage', { layout: 'auto' }, { x: 40, y: 2, w: 58, h: 70 }),
      L('scr2', 'screen', 'Screen share', { fit: 'contain' }, { x: 2, y: 2, w: 36, h: 40 }),
      L('cam2', 'camera', 'Cam', { deviceId: camId, device: 'Fake camera' }, { x: 2, y: 45, w: 20, h: 20 }),
      L('web2', 'web', 'Browser', { url: 'https://example.com/' }, { x: 60, y: 75, w: 38, h: 22 }),
    ] };
    const setupId = await makeSetup(host, 'E2E scene edit live', [MAIN, ALT]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordProgram:true,live:{setupId:ObjectId("${setupId}"),sceneId:"main",at:Date.now()}}})`);

    await hostEntersStudio(host);
    await host.getByTitle('Share your screen').click();
    await host.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
    await expect(host.locator('[data-layer="grid"] video').first()).toBeVisible({ timeout: 60_000 });
    // The host's own share is drawn in the stream (/egress, below); the host's Stream view draws other people's shares only.
    await expect(host.locator('[data-layer="cam"] video').first()).toBeVisible({ timeout: 60_000 });

    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    for (const id of ['grid', 'scr', 'cam']) await expect(egress.locator(`[data-layer="${id}"] video`).first()).toBeVisible({ timeout: 60_000 });

    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 60_000 });
    const recordedFrom = Date.now();
    await host.waitForTimeout(2500);

    const sockets = { host: 0, egress: 0 };
    host.on('websocket', () => { sockets.host += 1; });
    egress.on('websocket', () => { sockets.egress += 1; });
    const navs = { host: 0, egress: 0 };
    host.on('framenavigated', (f) => { if (f === host.mainFrame()) navs.host += 1; });
    egress.on('framenavigated', (f) => { if (f === egress.mainFrame()) navs.egress += 1; });
    await watch(host);
    await watch(egress);

    let scenes: Scn[] = [MAIN, ALT];
    // A step's name in both watch logs, so a failure says which step reloaded what.
    const step = async (label: string) => { for (const p of [host, egress]) await p.evaluate((l) => (window as unknown as { cueSceneWatch: Watch }).cueSceneWatch.notes.push(`@${l}`), label); };
    const edit = async (what: string, change: (s: Scn) => Scn, check: (p: Page) => Promise<void>) => {
      await step(what);
      scenes = scenes.map((s) => (s.id === 'main' ? change(s) : s));
      await save(host, scenes);
      await check(egress);
      await check(host);
      await host.waitForTimeout(800);
      test.info().annotations.push({ type: 'edit', description: what });
    };
    const layer = (id: string, patch: Partial<Lay> & { props?: Record<string, unknown> }) => (s: Scn): Scn => ({ ...s, layers: s.layers.map((l) => (l.id === id ? { ...l, ...patch, props: { ...l.props, ...(patch.props ?? {}) } } : l)) });

    await edit('move and resize the people grid', layer('grid', { x: 5, w: 50 }), async (p) => expect.poll(() => leftOf(p, 'grid'), { timeout: 15_000 }).toBe('5%'));
    await edit('people layout preset', layer('grid', { props: { layout: 'spotlight' } }), async (p) => expect(at(p, 'grid')).toBeVisible());
    await edit('move the camera source', layer('cam', { x: 62 }), async (p) => expect.poll(() => leftOf(p, 'cam'), { timeout: 15_000 }).toBe('62%'));
    await edit('move the screen and browser sources', (s) => layer('web', { x: 61 })(layer('scr', { x: 61 })(s)), async (p) => expect.poll(() => leftOf(p, 'web'), { timeout: 15_000 }).toBe('61%'));
    await edit('move the image', layer('img', { y: 50 }), async (p) => expect.poll(() => at(p, 'img').evaluate((el) => (el as HTMLElement).style.top), { timeout: 15_000 }).toBe('50%'));
    await edit('add a text source', (s) => ({ ...s, layers: [...s.layers, L('extra', 'text', 'Extra', { text: 'ADDED', size: 3, color: '#C7F000' }, { x: 2, y: 90, w: 40, h: 8 })] }), async (p) => expect(at(p, 'extra')).toContainText('ADDED', { timeout: 15_000 }));
    await edit('reword the title', layer('title', { props: { text: 'REWORDED' } }), async (p) => expect(at(p, 'title')).toContainText('REWORDED', { timeout: 15_000 }));
    await edit('remove the text source', (s) => ({ ...s, layers: s.layers.filter((l) => l.id !== 'extra') }), async (p) => expect(p.locator('[data-layer="extra"]')).toHaveCount(0, { timeout: 15_000 }));

    // Switch to a scene with the same people, screen and camera, and back.
    const switchTo = async (name: string, mark: string) => {
      await step(`switch to ${name}`);
      // The tab toggles its panel: open it only when it is closed.
      if (!(await host.getByRole('region', { name: 'Scenes' }).isVisible())) await host.getByRole('tab', { name: 'Scenes' }).click();
      await host.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: new RegExp(`^${name}`) }).first().click();
      await expect(at(egress, mark)).toBeVisible({ timeout: 15_000 });
      await expect(at(host, mark)).toBeVisible({ timeout: 15_000 });
      await host.waitForTimeout(800);
    };
    await switchTo('Alt', 'note');
    await switchTo('Main', 'title');

    // Studio Mode: line Alt up (the Preview monitor opens beside Program), Transition, then back to Main the same way.
    const strip = host.getByRole('region', { name: 'Scenes' });
    await strip.getByRole('button', { name: /^Studio Mode off/ }).click();
    for (const [name, mark] of [['Alt', 'note'], ['Main', 'title']] as const) {
      await step(`line up ${name}`);
      await strip.getByRole('button', { name: new RegExp(`^${name}`) }).first().click();
      await expect(host.getByRole('region', { name: 'Preview', exact: true })).toBeVisible({ timeout: 15_000 });
      await host.waitForTimeout(800);
      await step(`transition to ${name}`);
      await strip.getByRole('button', { name: 'Transition', exact: true }).click();
      await expect(at(egress, mark)).toBeVisible({ timeout: 15_000 });
      await expect(host.getByRole('region', { name: 'Preview', exact: true })).toBeHidden({ timeout: 15_000 });
      await host.waitForTimeout(800);
    }
    await strip.getByRole('button', { name: /^Studio Mode on/ }).click();

    // The studio's own scene editor open over the stage: hide the title there.
    await step('scene editor');
    await host.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = host.getByRole('dialog', { name: /Edit scene/ });
    await expect(editor).toBeVisible({ timeout: 60_000 });
    await host.waitForTimeout(2000);
    await editor.getByRole('region', { name: 'Sources' }).getByRole('button', { name: 'Hide Title' }).click();
    await expect(editor.getByRole('banner').getByRole('status')).toHaveText(/Saved/, { timeout: 30_000 });
    await expect(egress.locator('[data-layer="title"]')).toHaveCount(0, { timeout: 15_000 });
    await host.waitForTimeout(1500);
    await editor.getByRole('button', { name: 'Back to the show', exact: true }).click();
    await expect(editor).toBeHidden();
    await host.waitForTimeout(1500);

    const h = await read(host);
    const e = await read(egress);
    await host.screenshot({ path: test.info().outputPath('host-after-edits.png') });
    await egress.screenshot({ path: test.info().outputPath('egress-after-edits.png') });
    for (const [who, w] of [['host', h], ['egress', e]] as const) {
      const { notes, ...counts } = w;
      const say = `${who}: ${JSON.stringify(counts)} ${notes.filter((n, i) => !n.startsWith('@') || !notes[i + 1]?.startsWith('@')).join(', ')}`;
      expect.soft(w.emptied, say).toBe(0);
      expect.soft(w.swaps, say).toBe(0);
      expect.soft(w.added, say).toBe(0);
      expect.soft(w.removed, say).toBe(0);
      expect.soft(w.frameLoads, say).toBe(0);
      expect.soft(w.framesAdded, say).toBe(0);
      expect.soft(w.framesRemoved, say).toBe(0);
      expect.soft(w.missing, `${who}: program camera missing on ${w.missing} of ${w.ticks} frames`).toBe(0);
      expect.soft(w.dark, `${who}: program camera dark on ${w.dark} of ${w.ticks} frames`).toBe(0);
    }
    expect.soft(sockets, 'no socket or LiveKit connection made again').toEqual({ host: 0, egress: 0 });
    expect.soft(navs, 'no page reloaded').toEqual({ host: 0, egress: 0 });

    // The session kept running and the take is saved.
    await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible();
    expect(mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).status)`)).toBe('active');
    await host.getByRole('button', { name: /^Stop/ }).first().click();
    const { status, tracks } = await savedTracks(recordedFrom - 60_000, 240_000);
    expect(status).toBe('ready');
    expect(tracks.length).toBeGreaterThan(0);
    await rctx.close();
  } finally {
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordingActive:false},$unset:{recordProgram:1,show:1}})`);
    dropSetups(since);
  }
});
