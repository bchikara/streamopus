import { test, expect } from './support/test';
import { E2E, guestJoins, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, SIGNED_OUT, LIVEKIT_WS } from './support/helpers';
import { rendererToken } from './support/scenes';

/**
 * Cue cards (StreamYard's @mention banner): the producer sends "Wrap up in
 * 2 min" to one guest. Only that guest sees it; the host does not and the
 * stream renderer never does. The guest dismisses it and the producer's
 * receipt turns to "Seen".
 */

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('producer cues one guest: only they see it, never the host or the stream, and the producer sees Seen', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await hostEntersStudio(host);
  const g = await newPerson(browser);
  await guestJoins(g.page, 'Grace');
  const p = await newPerson(browser);
  await producerJoins(p.page, producerLink());

  const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
  const egress = await rctx.newPage();
  await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);

  // From the producer's People row for Grace.
  await p.page.getByRole('tab', { name: 'People' }).first().click();
  await p.page.getByRole('button', { name: 'Cue card to Grace' }).click({ timeout: 60_000 });
  const composer = p.page.getByTestId('cue-composer');
  await expect(composer.getByRole('radio', { name: 'Grace' })).toHaveAttribute('aria-checked', 'true');
  await composer.getByRole('button', { name: 'Wrap up in 2 min' }).click();

  await expect(g.page.getByTestId('cue-card')).toContainText('Wrap up in 2 min', { timeout: 15_000 });
  await expect(p.page.getByTestId('cue-receipt')).toContainText('Sent');
  // Never on air: not for the host, not in the renderer, not in the LiveKit room metadata.
  await host.waitForTimeout(1_500);
  await expect(host.getByTestId('cue-card')).toHaveCount(0);
  await expect(egress.getByText('Wrap up in 2 min')).toHaveCount(0);
  expect(await egress.content()).not.toContain('Wrap up in 2 min');

  await g.page.getByTestId('cue-card-dismiss').click();
  await expect(g.page.getByTestId('cue-card')).toHaveCount(0);
  await expect(p.page.getByTestId('cue-receipt')).toHaveAttribute('data-status', 'seen', { timeout: 15_000 });
  await expect(p.page.getByTestId('cue-receipt')).toContainText('Seen by Grace');

  await rctx.close();
  await g.ctx.close();
  await p.ctx.close();
});
