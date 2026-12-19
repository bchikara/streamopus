import { test, expect, type Page } from './support/test';
import { E2E, hostEntersStudio, resetSession, SIGNED_OUT } from './support/helpers';

/* Temporary repro (not committed): guest turns mic and camera off in the green room, then joins a studio the host is in. */

const OUT = process.env.AUDIT_DIR ?? '/tmp/audit';
const shot = async (page: Page, name: string) => { await page.waitForTimeout(1500); await page.screenshot({ path: `${OUT}/${name}.png` }); };

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('guest with mic and camera off joins while the host is on stage', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await hostEntersStudio(host);
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT });
  const g = await ctx.newPage();
  const logs: string[] = [];
  g.on('console', (m) => { if (m.type() === 'error' || /reconnect|disconnect/i.test(m.text())) logs.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
  g.on('pageerror', (e) => logs.push(`pageerror: ${e.message.slice(0, 300)}`));
  await g.goto(E2E.guestLink);
  await g.getByLabel('Your name').fill('Audit Guest', { timeout: 120_000 });
  await g.getByRole('button', { name: /Join now/i }).click();
  await expect(g.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });
  const allow = g.getByRole('button', { name: /Allow camera and mic/i });
  if (await allow.isVisible().catch(() => false)) await allow.click();
  await g.getByRole('button', { name: 'Mute your mic' }).first().click({ timeout: 60_000 });
  await g.getByRole('button', { name: 'Turn off your camera' }).first().click();
  await shot(g, 'g1-greenroom-off');
  await g.getByRole('button', { name: /^(Join now|Enter studio)/i }).click();
  await g.waitForTimeout(8000);
  await shot(g, 'g2-studio-desk');
  const state = await g.evaluate(() => {
    const t = (sel: string) => Array.from(document.querySelectorAll(sel)).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 60));
    const tabs = Array.from(document.querySelectorAll('[role="tab"]')).map((e) => { const r = e.getBoundingClientRect(); return `${e.getAttribute('aria-label')} y=${Math.round(r.top)}..${Math.round(r.bottom)} vh=${innerHeight}`; });
    return { buttons: t('footer button'), tabs, status: t('[role="status"]'), stage: document.querySelector('section[aria-label="Stage"]')?.textContent?.slice(0, 200) };
  });
  process.stdout.write(`\n[state] ${JSON.stringify(state, null, 1)}\n[logs]\n${logs.slice(0, 30).join('\n')}\n`);
  await shot(host, 'g3-host-sees');
  // Drop the network for 20 s, then back: are mic and camera still off?
  await ctx.setOffline(true);
  await g.waitForTimeout(20000);
  await shot(g, 'g5-offline');
  await ctx.setOffline(false);
  await g.waitForTimeout(20000);
  await shot(g, 'g6-back');
  const after = await g.evaluate(() => Array.from(document.querySelectorAll('footer button')).map((e) => (e.textContent || '').trim()).filter(Boolean));
  process.stdout.write(`\n[after reconnect] ${JSON.stringify(after)}\n[logs2]\n${logs.slice(0, 40).join('\n')}\n`);
  await g.setViewportSize({ width: 390, height: 844 });
  await shot(g, 'g4-studio-phone');
  await ctx.close();
});
