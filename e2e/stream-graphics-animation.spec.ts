import { test, expect, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, SIGNED_OUT, signIn, LIVEKIT_WS } from './support/helpers';
import { API } from './support/editor';
import { dropSetups, makeSetup, rendererToken } from './support/scenes';

/**
 * Animated stream graphics (lib/stage/motion.ts, tracker overlay-animated-lower-thirds):
 * a lower third fired from the Show panel slides in on the stream renderer (the page
 * LiveKit egress records), sampled frame by frame; hiding it plays it out before it
 * leaves; a scene graphic switched off in the Show panel's Graphics card fades out;
 * the Social handles widget shows the brand kit's handles with drawn marks and cycles
 * through them on the clock.
 */

const L = (id: string, type: string, name: string, p: Record<string, unknown> = {}, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, ...at, props: p });

const bearer = async (page: Page): Promise<Record<string, string>> => {
  const t = await page.evaluate(() => localStorage.getItem('token'));
  return t ? { Authorization: `Bearer ${t}` } : {};
};

async function streamView(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
}

interface Sample { t: number; transform: string; opacity: number; clip: string; present: boolean }

/**
 * Samples one layer's frame on every animation frame for `ms`: its computed transform,
 * opacity and clip, starting as soon as the layer exists.
 */
async function sampleLayer(page: Page, selector: string, ms: number): Promise<Sample[]> {
  return page.evaluate(async ({ selector, ms }) => {
    const out: Array<{ t: number; transform: string; opacity: number; clip: string; present: boolean }> = [];
    const waitFor = async () => { for (let i = 0; i < 600 && !document.querySelector(selector); i++) await new Promise((r) => requestAnimationFrame(r)); };
    await waitFor();
    const start = performance.now();
    while (performance.now() - start < ms) {
      const el = document.querySelector(selector) as HTMLElement | null;
      const cs = el ? getComputedStyle(el) : null;
      out.push({ t: performance.now() - start, transform: cs?.transform ?? 'none', opacity: cs ? Number(cs.opacity) : 0, clip: cs?.clipPath ?? 'none', present: Boolean(el) });
      await new Promise((r) => requestAnimationFrame(r));
    }
    return out;
  }, { selector, ms });
}

/** The x translation of a computed matrix, in px (0 for none). */
const tx = (m: string): number => { const v = /matrix\(([^)]+)\)/.exec(m)?.[1].split(',').map(Number); return v ? v[4] : 0; };

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('graphics animate in and out on the stream, and the handles widget cycles', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  const since = Date.now();
  let brandId = '';
  try {
    await signIn(host);
    // A brand kit with handles typed the way people paste them: links and @s.
    const br = await host.request.post(`${API}/api/brands`, { headers: await bearer(host), data: { name: 'E2E handles', handles: { x: '@cuehq', youtube: 'https://www.youtube.com/@CueShow', website: 'https://www.cue.live/' } } });
    expect(br.status(), await br.text()).toBe(201);
    const brand = (await br.json()) as { brand: { id: string; handles: Record<string, string> } };
    brandId = brand.brand.id;
    expect(brand.brand.handles).toEqual({ youtube: 'CueShow', x: 'cuehq', website: 'cue.live' });

    const setupId = await makeSetup(host, 'E2E animated graphics', [{ id: 'anim1', name: 'Live', layers: [
      L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
      L('grid', 'grid', 'Everyone', { nameTags: true, layout: 'auto', fit: 'fill' }, { x: 5, y: 5, w: 60, h: 60 }),
      L('logo', 'text', 'Logo', { text: 'CUE LIVE', size: 3, color: '#FFFFFF', motionIn: 'fade', motionOut: 'fade', motionMs: 1200, motionDelay: 0 }, { x: 80, y: 2, w: 18, h: 8 }),
      L('social', 'widget', 'Handles', { kind: 'social', layout: 'cycle', seconds: 2, only: '', size: 2.2, color: '#FFFFFF', accent: '#C7F000', background: '#0A0A0Acc' }, { x: 66, y: 86, w: 30, h: 8 }),
    ] }]);
    const put = await host.request.put(`${API}/api/setups/${setupId}`, { headers: await bearer(host), data: { brandId } });
    expect(put.ok(), await put.text()).toBe(true);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"anim1",at:Date.now()}}})`);

    await hostEntersStudio(host);
    await streamView(host);
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
    const egress = await rctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    await expect(egress.locator('[data-layer="logo"]')).toContainText('CUE LIVE', { timeout: 60_000 });

    // Social handles: drawn marks (no logo files), cleaned handles, and the shown one changes on the clock.
    const social = egress.locator('[data-layer="social"]');
    await expect(social).toContainText(/@CueShow|@cuehq|cue\.live/, { timeout: 20_000 });
    expect(await social.locator('img').count()).toBe(0);
    expect(await social.locator('svg').count()).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (let i = 0; i < 12 && seen.size < 3; i++) {
      seen.add((await social.locator('[data-social-index]').getAttribute('data-social-index')) ?? '');
      await egress.waitForTimeout(700);
    }
    expect(seen.size, `indexes seen: ${[...seen].join(',')}`).toBeGreaterThanOrEqual(2);

    // Lower third from the Show panel: slides in from the left on the stream, frame by frame.
    await host.getByRole('tab', { name: 'Show' }).click();
    const panel = host.getByRole('complementary').filter({ has: host.getByRole('heading', { name: 'Show' }) }).filter({ visible: true }).last();
    await panel.getByLabel('Name').fill('Ada Lovelace');
    await panel.getByLabel('Second line').fill('Guest');
    await panel.getByRole('radio', { name: 'Stay', exact: true }).click();
    const lt = '[data-layer^="show-lt-"]';
    const sampling = sampleLayer(egress, lt, 1500);
    await panel.getByRole('button', { name: 'Show', exact: true }).click();
    const inFrames = (await sampling).filter((s) => s.present);
    const xs = inFrames.map((s) => tx(s.transform));
    expect(inFrames.length, 'frames sampled while it came in').toBeGreaterThan(5);
    expect(Math.min(...xs), `x positions: ${xs.slice(0, 8).join(', ')}`).toBeLessThan(-5);
    expect(Math.abs(xs[xs.length - 1]), 'settles in place').toBeLessThan(0.5);
    expect(new Set(xs.map((x) => Math.round(x))).size, 'moves through several positions').toBeGreaterThan(2);
    await expect(egress.locator(lt)).toContainText('Ada Lovelace');
    await expect(egress.locator(lt)).toHaveAttribute('data-motion', 'on');

    // Hide now: it plays out (moves left and fades), then leaves the stream.
    const outSampling = sampleLayer(egress, lt, 1200);
    await panel.getByRole('button', { name: 'Hide now' }).click();
    const outFrames = (await outSampling).filter((s) => s.present);
    const outXs = outFrames.map((s) => tx(s.transform));
    expect(Math.min(...outXs), `out x positions: ${outXs.slice(-8).join(', ')}`).toBeLessThan(-5);
    expect(outFrames.some((s) => s.opacity < 0.5) || outFrames.some((s) => !s.present), 'fades out').toBe(true);
    await expect(egress.locator(lt)).toHaveCount(0, { timeout: 16_000 });

    // A scene graphic switched off from the Graphics card fades out (opacity falls over time), then is gone.
    const graphics = panel.getByRole('region', { name: 'Graphics' });
    const fadeSampling = sampleLayer(egress, '[data-layer="logo"]', 1600);
    await graphics.getByRole('switch', { name: 'Logo on air' }).click();
    const fade = (await fadeSampling).filter((s) => s.present).map((s) => s.opacity);
    expect(fade.some((o) => o > 0.3 && o < 0.9), `opacity frames: ${fade.slice(0, 12).join(', ')}`).toBe(true);
    await expect(egress.locator('[data-layer="logo"]')).toHaveCount(0, { timeout: 16_000 });
    // And back on: it fades in again.
    await graphics.getByRole('switch', { name: 'Logo on air' }).click();
    await expect(egress.locator('[data-layer="logo"]')).toContainText('CUE LIVE', { timeout: 10_000 });

    await egress.screenshot({ path: test.info().outputPath('egress-animated.png') });
    await rctx.close();
  } finally {
    if (brandId) await host.request.delete(`${API}/api/brands/${brandId}`, { headers: await bearer(host) }).catch(() => undefined);
    resetSession();
    dropSetups(since);
  }
});
