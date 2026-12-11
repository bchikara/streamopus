/**
 * Screenshots of the public landing and pricing pages for docs/landing/
 * (prod-landing-retheme): desktop 1440 px and phone 390 px, full page, reduced
 * motion so every drawing shows its finished state.
 *
 *   BASE=http://localhost:3000 node scripts/landing-shots.cjs
 */
const path = require('node:path');
const { chromium } = require('@playwright/test');

const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = path.join(__dirname, '../docs/landing');
const SHOTS = [
  { name: 'landing-desktop', url: '/', viewport: { width: 1440, height: 900 }, mobile: false },
  { name: 'landing-phone-390', url: '/', viewport: { width: 390, height: 844 }, mobile: true },
  { name: 'pricing-desktop', url: '/pricing', viewport: { width: 1440, height: 900 }, mobile: false },
  { name: 'pricing-phone-390', url: '/pricing', viewport: { width: 390, height: 844 }, mobile: true },
];

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  for (const s of SHOTS) {
    const ctx = await browser.newContext({ viewport: s.viewport, isMobile: s.mobile, hasTouch: s.mobile, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto(BASE + s.url, { waitUntil: 'networkidle', timeout: 180_000 });
    if (s.url === '/pricing') await page.getByTestId('pricing-plans').waitFor({ timeout: 60_000 });
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' }); // the dev server's badge
    // Scroll through once so in-view drawings and lazy posters settle, then back to the top.
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); }
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(500);
    // Chrome repeats the top of the page in full-page captures taller than 16384 px, so long pages go in parts.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    const PART = 12000;
    if (height <= 16000) await page.screenshot({ path: path.join(OUT, `${s.name}.jpg`), fullPage: true, type: 'jpeg', quality: 70 });
    else {
      for (let i = 0, y = 0; y < height; i++, y += PART) {
        await page.screenshot({ path: path.join(OUT, `${s.name}-part${i + 1}.jpg`), fullPage: true, clip: { x: 0, y, width: s.viewport.width, height: Math.min(PART, height - y) }, type: 'jpeg', quality: 70 });
      }
    }
    await ctx.close();
    process.stdout.write(`${s.name}\n`);
  }
  await browser.close();
})();
