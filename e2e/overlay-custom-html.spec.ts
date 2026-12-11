import { test, expect, type Frame } from './support/test';
import { API_URL, signIn } from './support/helpers';
import { dropSetups, makeSetup, openEditor } from './support/scenes';

/**
 * Custom HTML/CSS widget (overlay-custom-html): drawn in the pack-origin
 * sandbox (backend utils/customWidgetPage.ts, frontend
 * components/stage/CustomFrame.tsx), never as srcdoc on the app's origin.
 * The creator's code runs and draws, but cannot read cookies or the parent
 * page, and cannot reach the network (connect-src 'none'). Needs the stack
 * with the pack origin (PACK_CONTENT_PORT/ORIGIN, and the web app built with
 * NEXT_PUBLIC_PACK_CONTENT_ORIGIN).
 */

test.use({ actionTimeout: 20_000 });

const HTML = [
  '<style>#t{color:#C7F000;font:700 24px system-ui}</style><div id="t">waiting</div>',
  '<script>var out=[];',
  "try{document.cookie;out.push('cookie-open')}catch(e){out.push('no-cookie')}",
  "try{parent.parent.document.title;out.push('parent-open')}catch(e){out.push('parent-closed')}",
  `fetch(${JSON.stringify(`${API_URL}/health/live`)}).then(function(){t.textContent=out.concat('net-open').join(' ')},function(){t.textContent=out.concat('net-blocked').join(' ')});`,
  '</script>',
].join('');

test('custom widget runs in the pack-origin sandbox with no network', async ({ page }) => {
  const since = Date.now();
  try {
    await signIn(page);
    const id = await makeSetup(page, 'E2E custom widget', [{ id: 'c1', name: 'Main', layers: [
      { id: 'cw', type: 'widget', name: 'Mine', x: 10, y: 10, w: 50, h: 30, props: { kind: 'custom', html: HTML } },
    ] }]);
    await openEditor(page, id);
    const outer = page.locator('[data-layer="cw"] iframe[data-custom-frame]').first();
    await expect(outer).toHaveAttribute('src', /\/ch$/, { timeout: 60_000 });
    await expect(outer).toHaveAttribute('sandbox', 'allow-scripts');
    expect(await outer.getAttribute('srcdoc')).toBeNull();
    const appOrigin = new URL(page.url()).origin;
    expect(new URL((await outer.getAttribute('src'))!).origin).not.toBe(appOrigin);

    let widget: Frame | undefined;
    await expect.poll(() => { widget = page.frames().find((f) => /\/cw$/.test(f.url())); return Boolean(widget); }, { timeout: 30_000 }).toBe(true);
    await expect.poll(async () => widget!.evaluate(() => document.getElementById('t')?.textContent ?? ''), { timeout: 30_000 }).toBe('no-cookie parent-closed net-blocked');
    await expect(outer).toHaveAttribute('data-custom-frame', 'ready');
    await page.screenshot({ path: test.info().outputPath('custom-widget.png') });
  } finally {
    dropSetups(since);
  }
});
