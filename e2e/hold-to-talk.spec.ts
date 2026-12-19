import { test, expect } from './support/test';
import { hostEntersStudio, resetSession } from './support/helpers';

/**
 * Hold Space to talk while muted (components/studio/StudioShortcuts.tsx),
 * the Zoom and Discord habit: muted, holding Space turns the mic on until
 * the key comes up; a held key's repeats do nothing more; Space while the
 * mic is already on never mutes it; typing in a field and Space on a focused
 * button keep their usual meaning; leaving the window while holding mutes
 * again. Written next to e2e/marks.spec.ts; not yet run.
 */

test.beforeEach(() => resetSession());

test('hold Space: talk while muted, back to muted on release', async ({ page: host }) => {
  await hostEntersStudio(host);
  const stage = host.locator('body');
  const muted = host.getByTitle('Unmute your mic');

  // Start muted.
  await stage.press('m');
  await expect(muted).toBeVisible();
  await host.locator('body').click({ position: { x: 5, y: 5 } });

  // Held: the mic is on, and stays on through the key's repeats.
  await host.keyboard.down('Space');
  await expect(muted).toHaveCount(0);
  await host.keyboard.down('Space');
  await host.keyboard.down('Space');
  await host.waitForTimeout(500);
  await expect(muted).toHaveCount(0);
  await host.screenshot({ path: test.info().outputPath('talking.png') });

  // Released: muted again.
  await host.keyboard.up('Space');
  await expect(muted).toBeVisible();

  // A second hold works the same way.
  await host.keyboard.down('Space');
  await expect(muted).toHaveCount(0);
  await host.keyboard.up('Space');
  await expect(muted).toBeVisible();
});

test('hold Space: never mutes an open mic, leaves fields and buttons alone, ends on blur', async ({ page: host }) => {
  await hostEntersStudio(host);
  const stage = host.locator('body');
  const muted = host.getByTitle('Unmute your mic');
  await expect(muted).toHaveCount(0);

  // Mic already on: holding and releasing Space changes nothing.
  await host.keyboard.down('Space');
  await host.waitForTimeout(300);
  await host.keyboard.up('Space');
  await host.waitForTimeout(300);
  await expect(muted).toHaveCount(0);

  await stage.press('m');
  await expect(muted).toBeVisible();

  // Typing in a field: a space is a space, the mic stays muted.
  await host.evaluate(() => {
    const input = document.createElement('input');
    input.id = 'e2e-typing';
    input.setAttribute('aria-label', 'Typing check');
    document.body.appendChild(input);
  });
  const field = host.getByLabel('Typing check');
  await field.focus();
  await host.keyboard.down('Space');
  await host.waitForTimeout(300);
  await expect(muted).toBeVisible();
  await host.keyboard.up('Space');
  await expect(field).toHaveValue(' ');
  await host.evaluate(() => document.getElementById('e2e-typing')?.remove());

  // Space on a focused button presses that button instead (here: unmute itself, then mute again with M).
  await muted.focus();
  await host.keyboard.press('Space');
  await expect(muted).toHaveCount(0);
  await host.locator('body').click({ position: { x: 5, y: 5 } });
  await stage.press('m');
  await expect(muted).toBeVisible();

  // Holding, then the window loses focus (switching apps): the mic goes back to muted without a keyup.
  await host.keyboard.down('Space');
  await expect(muted).toHaveCount(0);
  await host.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(muted).toBeVisible();
  await host.keyboard.up('Space');
  await expect(muted).toBeVisible();
});
