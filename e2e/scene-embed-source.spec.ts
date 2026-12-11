import { test, expect } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, signIn, LIVEKIT_WS } from './support/helpers';
import { addSource, dropSetups, layersOf, makeSetup, openEditor, props, rendererToken, saved } from './support/scenes';

/**
 * Video or slides link as a scene source (frontend lib/stage/embed.ts, backend
 * utils/embedSource.ts): the editor refuses a link outside YouTube, Vimeo,
 * Twitch clips and Google Slides; an allowed link is saved with its provider;
 * the studio and the stream renderer (/egress) draw it as Cue's own player
 * address in a sandboxed frame. A layer written past the editor with another
 * address is blanked by the server, and a browser source pointing at Cue's own
 * app is never framed. The players are answered locally (no outside network).
 */

test.use({ actionTimeout: 20_000 });

const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const L = (id: string, type: string, name: string, p: Record<string, unknown>, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 40, h: 40, ...at, props: p });

test('video embed: allowlisted link only, sandboxed player in the studio and on /egress', async ({ page, browser }) => {
  test.setTimeout(400_000);
  const since = Date.now();
  await page.context().route(/youtube-nocookie\.com|player\.vimeo\.com|clips\.twitch\.tv/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>player</title>' }));
  try {
    await signIn(page);
    const id = await makeSetup(page, 'E2E embed source', [{ id: 'e1', name: 'Show', layers: [] }]);
    await openEditor(page, id);
    await addSource(page, 'Video or slides link', 'E2E Embed');
    const link = props(page).getByRole('textbox', { name: 'Link' });
    await link.fill('https://evil.example/watch?v=dQw4w9WgXcQ');
    await link.press('Enter');
    await expect(props(page).getByText('Paste a YouTube, Vimeo, Twitch clip or Google Slides link')).toBeVisible();
    await link.fill(YT);
    await link.press('Enter');
    await expect(props(page).getByText('YouTube, ready to play')).toBeVisible();
    await saved(page);
    const layer = layersOf(id, 'e1').find((l) => l.name === 'E2E Embed')!;
    expect(layer.type).toBe('web');
    expect(layer.props.embed).toBe('youtube');
    expect(layer.props.url).toBe(YT);
    const frame = page.locator(`[data-layer="${layer.id}"] iframe`).first();
    await expect(frame).toHaveAttribute('src', /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/);
    await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');

    // Written past the editor: the server blanks an address outside the allowlist on an embed layer.
    const res = await page.request.put(`${process.env.E2E_API_URL ?? 'https://localhost:8000'}/api/setups/${id}`, {
      headers: { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('token'))}` },
      data: { scenes: [{ id: 'e1', name: 'Show', layers: [
        L('emb', 'web', 'Embed', { url: YT, embed: 'link' }),
        L('evil', 'web', 'Evil', { url: 'https://evil.example/x', embed: 'youtube' }),
        L('self', 'web', 'Self', { url: `${process.env.E2E_BASE_URL ?? 'https://localhost:3000'}/dashboard` }, { x: 55 }),
      ] }] },
    });
    expect(res.status(), await res.text()).toBeLessThan(300);
    const stored = layersOf(id, 'e1');
    expect(stored.find((l) => l.id === 'evil')!.props.url).toBe('');
    expect(stored.find((l) => l.id === 'emb')!.props.embed).toBe('youtube');

    // On air: the studio program and the stream renderer draw the same player, and never the app's own page.
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${id}"),sceneId:"e1"}}})`);
    await hostEntersStudio(page);
    await page.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
    await expect(page.locator('[data-layer="emb"] iframe[data-embed="youtube"]').first()).toHaveAttribute('src', /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/, { timeout: 60_000 });
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: { cookies: [], origins: [] } });
    await ctx.route(/youtube-nocookie\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>player</title>' }));
    const egress = await ctx.newPage();
    await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
    const onAir = egress.locator('[data-layer="emb"] iframe');
    await expect(onAir).toHaveAttribute('src', /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?autoplay=1&mute=1/, { timeout: 60_000 });
    await expect(onAir).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
    await expect(egress.locator('[data-layer="evil"] iframe')).toHaveCount(0);
    await expect(egress.locator('[data-layer="self"] iframe')).toHaveCount(0);
    await egress.screenshot({ path: test.info().outputPath('egress-embed.png') });
    await ctx.close();
  } finally {
    resetSession();
    dropSetups(since);
  }
});
