import { test, expect, type Page } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, signIn } from './support/helpers';
import { dropSetups, makeSetup } from './support/scenes';

/**
 * Scenes only when they matter (frontend lib/studio/sceneVisibility.ts, owner
 * decision studio-scenes-when-needed): a plain recording or an idle call shows
 * no Stream view, no Scenes tab and no "Send to air"; a setup chosen to go live
 * brings them back; a guest never sees scenes. Plus the one status line per role.
 */

const setRecordProgram = (on: boolean) => mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordProgram:${on}}})`);
const stageSwitch = (page: Page) => page.getByRole('radiogroup', { name: 'Stage shows' });
const scenesTab = (page: Page) => page.getByRole('tab', { name: 'Scenes' });

test.beforeEach(() => { resetSession(); setRecordProgram(false); });
test.afterAll(() => { resetSession(); setRecordProgram(false); });

test('plain recording: no Stream view, no Scenes tab, no Send to air; Plan the stream stays in More', async ({ page: host }) => {
  await hostEntersStudio(host);
  await expect(host.getByRole('status').filter({ hasText: 'Not recording' }).first()).toBeVisible();
  await expect(scenesTab(host)).toHaveCount(0);
  await expect(stageSwitch(host)).toHaveCount(0);

  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await expect(scenesTab(host)).toHaveCount(0);
  await expect(stageSwitch(host)).toHaveCount(0);
  await expect(host.getByRole('button', { name: 'Send to air' })).toHaveCount(0);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  // Hosts can still prepare: More, Plan the stream opens the Scenes panel.
  await host.getByRole('button', { name: 'More', exact: true }).first().click();
  await host.getByRole('menuitem', { name: 'Plan the stream' }).click();
  await expect(scenesTab(host)).toBeVisible();
  await expect(host.getByText(/What viewers see|Setup/).first()).toBeVisible();
});

test('a setup chosen to go live brings the Stream view switch and the Scenes tab', async ({ page: host }) => {
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E scene visibility', [{ id: 'vis1', name: 'Opening', layers: [] }]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"vis1"}}})`);
    await hostEntersStudio(host);
    await expect(stageSwitch(host).getByRole('radio', { name: 'Stream view' })).toBeVisible({ timeout: 60_000 });
    await expect(scenesTab(host)).toBeVisible();
    // Chosen, not streamed: Ready, never On air (studio roles audit #3).
    await expect(host.getByText(/Ready · Opening/)).toBeVisible();
    await expect(host.getByText(/On air · Opening/)).toHaveCount(0);
    // Nothing composed is going out, so nothing waits to be sent to air.
    await expect(host.getByRole('button', { name: 'Send to air' })).toHaveCount(0);
  } finally {
    dropSetups(since);
  }
});

test('a guest never sees scenes; each role reads its own status line', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  const since = Date.now();
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E scene visibility guest', [{ id: 'vis2', name: 'Opening', layers: [] }]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"vis2"}}})`);
    await hostEntersStudio(host);
    await guestJoins(guest, 'Vis Guest');

    // Backstage first: not seen or recorded, and no scenes at all.
    await expect(guest.getByText('Backstage · not seen or recorded')).toBeVisible({ timeout: 60_000 });
    await expect(scenesTab(guest)).toHaveCount(0);
    await expect(stageSwitch(guest)).toHaveCount(0);
    await expect(guest.getByText(/Stream view|On air ·|Ready ·|Send to air/)).toHaveCount(0);

    await bringOn(host, 'Vis Guest');
    // After a take the guest's line says Safe to close until the next take (upload progress), else Not recording.
    await expect(guest.getByText('Not recording').or(guest.getByText(/Safe to close/)).first()).toBeVisible({ timeout: 60_000 });

    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(host.getByText(/Recording · \d+:\d\d/)).toBeVisible({ timeout: 30_000 });
    await expect(guest.getByText('You’re being recorded', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(scenesTab(guest)).toHaveCount(0);
    await host.getByRole('button', { name: /^Stop/ }).first().click();
    // After a take the guest's line says Safe to close until the next take (upload progress), else Not recording.
    await expect(guest.getByText('Not recording').or(guest.getByText(/Safe to close/)).first()).toBeVisible({ timeout: 60_000 });
  } finally {
    await ctx.close();
    dropSetups(since);
  }
});

test('a producer reads the host status plus that they are not seen or recorded', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  const { ctx, page: producer } = await newPerson(browser);
  try {
    await hostEntersStudio(host);
    await producerJoins(producer, `/join/${token}`);
    await expect(producer.getByText(/Not recording · You’re not seen or recorded/)).toBeVisible({ timeout: 60_000 });
    await expect(scenesTab(producer)).toHaveCount(0);
    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(producer.getByText(/Recording · \d+:\d\d · You’re not seen or recorded/)).toBeVisible({ timeout: 30_000 });
    await host.getByRole('button', { name: /^Stop/ }).first().click();
  } finally {
    await ctx.close();
  }
});
