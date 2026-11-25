import { test, expect } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, signIn } from './support/helpers';

/**
 * Off-air scene editing (backend services/stageState.ts onAirVersion): while
 * a take is recording, edits to the scene on air wait. The host is told and
 * picks when to send them to air. Clicked through in the real editor, in a
 * second tab, during a real recording.
 */

const MARK = `Off-air check ${Date.now()}`;

test.beforeEach(() => resetSession());

test('editing the on-air scene during a take waits for Send to air', async ({ page: host }) => {
  let setupId = '';
  try {
    // A throwaway setup of the test account, made the session's live setup.
    await signIn(host);
    setupId = await host.evaluate(async (api) => {
      const token = localStorage.getItem('token');
      const r = await fetch(`${api}/api/setups`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ name: 'E2E off-air' }) });
      return (await r.json()).setup.id as string;
    }, process.env.E2E_API_URL ?? 'https://localhost:8000');
    const sceneId = mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes[0].id)`);
    // The scene is on air only when something composed is made: here the finished-show recording (a plain take pins nothing).
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordProgram:true,live:{setupId:ObjectId("${setupId}"),sceneId:"${sceneId}"}}})`);

    await hostEntersStudio(host);
    // The studio opens on People; the on-air design is in Stream view.
    await host.getByRole('radiogroup', { name: 'Stage shows' }).getByRole('radio', { name: 'Stream view' }).click({ timeout: 60_000 });
    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => mongo(`print(Boolean(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).live.pinned))`), { timeout: 15_000 }).toBe('true');

    // The scene editor in another tab: add a Text source to the scene on air.
    const editor = await host.context().newPage();
    await editor.goto(`/dashboard/setups/${setupId}/scenes`);
    await editor.getByRole('button', { name: 'Add source' }).first().click({ timeout: 60_000 });
    const dialog = editor.getByRole('dialog', { name: 'Add a source' });
    await dialog.getByPlaceholder('Search').fill('Text');
    await dialog.getByRole('button', { name: /^Text/ }).first().click();
    await dialog.getByRole('button', { name: 'Add source' }).click();
    const text = editor.getByRole('textbox', { name: 'Text', exact: true });
    await text.fill(MARK);
    await text.blur();
    await expect(editor.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => mongo(`print(db.setups.countDocuments({_id:ObjectId("${setupId}"),"scenes.layers.props.text":"${MARK}"}))`)).toBe('1');
    // The take is live in the studio tab: this tab must not call it interrupted.
    await expect(editor.getByText('A recording was interrupted')).toHaveCount(0);

    // The studio: told about the change; what goes out is still the version from before.
    await host.bringToFront();
    const notice = host.getByText(/while on air\. Viewers still see the earlier version/);
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await host.screenshot({ path: test.info().outputPath('pending.png') });
    expect(mongo(`print(JSON.stringify(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).live.pinned.scene).includes("${MARK}"))`)).toBe('false');
    await expect(host.getByText(MARK)).toHaveCount(0);

    // Send to air: the edited version is what goes out now.
    await host.getByRole('button', { name: 'Send to air' }).click();
    await expect(notice).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(() => mongo(`print(JSON.stringify(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).live.pinned.scene).includes("${MARK}"))`), { timeout: 15_000 }).toBe('true');
    await expect(host.getByText(MARK).first()).toBeVisible({ timeout: 15_000 });
    await host.screenshot({ path: test.info().outputPath('sent.png') });

    await host.getByRole('button', { name: /^Stop/ }).first().click();
    await editor.close();
  } finally {
    if (setupId) mongo(`db.setups.deleteOne({_id:ObjectId("${setupId}")})`);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{recordProgram:false}})`);
    resetSession();
  }
});
