import { test, expect, type Page } from './support/test';
import { E2E, guestLeavesGreenRoom, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, signIn } from './support/helpers';
import { dropSetups, makeSetup } from './support/scenes';

/**
 * Studio leftovers after the roles audit (2026-12-05):
 * - #1 a guest sets their own title on screen, in the green room and from More in the studio;
 * - #2 a producer who may only arrange and reword is offered only those tools;
 * - #3 that producer's edits stay with this session; the host's saved setup never changes;
 * - #4 Go live lists only the setups the host can use, and says why others are missing;
 * - #5 Go live's "Edit scenes" opens the studio's own editor, not a new tab;
 * - #7 the Show panel's scene bar wraps on desktop, so every scene stays reachable.
 */

const sessionOf = (path: string) => mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(JSON.stringify(s ? s.${path} : null))`);

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

const L = (id: string, type: string, name: string, p: Record<string, unknown> = {}, at: Record<string, number> = {}) => ({ id, type, name, x: 10, y: 10, w: 30, h: 20, ...at, props: p });
const LIVE = { id: 'lo1', name: 'Live', layers: [
  L('bg', 'color', 'Back', { color: '#0A0A0A' }, { x: 0, y: 0, w: 100, h: 100 }),
  L('grid', 'grid', 'Everyone', { nameTags: true, layout: 'auto', fit: 'fill' }, { x: 5, y: 5, w: 90, h: 70 }),
  L('words', 'text', 'Show title', { text: 'Saved words', size: 4, color: '#FFFFFF' }, { x: 5, y: 80, w: 60, h: 10 }),
] };
const BRB = { id: 'lo2', name: 'Back soon', layers: [L('bg2', 'color', 'Back', { color: '#202020' }, { x: 0, y: 0, w: 100, h: 100 })] };

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('a guest sets their own title on screen in the green room and from the studio', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await hostEntersStudio(host);
  const g = await newPerson(browser);
  const guest = g.page;
  await guest.goto(E2E.guestLink);
  await guest.getByLabel('Your name').fill('Tia Title', { timeout: 120_000 });
  await guest.getByRole('button', { name: /Join now/i }).click();
  await expect(guest.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });
  const field = guest.getByTestId('own-title');
  await expect(field).toBeVisible({ timeout: 60_000 });
  await expect(guest.getByText('Your title on screen')).toBeVisible();
  await field.fill('Founder, Acme');
  await guestLeavesGreenRoom(guest);
  const guestId = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).crew.find(c=>c.name==="Tia Title").userId.toHexString())`);
  await expect.poll(() => sessionOf(`show && s.show.titles && s.show.titles["${guestId}"]`), { timeout: 30_000 }).toBe('"Founder, Acme"');

  // From the studio: More > Your title on screen, prefilled with the saved one.
  await guest.getByRole('button', { name: 'More', exact: true }).click({ timeout: 60_000 });
  await guest.getByRole('menuitem', { name: 'Your title on screen' }).click();
  const dialog = guest.getByTestId('own-title-dialog');
  const input = dialog.getByRole('textbox', { name: 'Your title on screen' });
  await expect(input).toHaveValue('Founder, Acme', { timeout: 30_000 });
  await input.fill('CTO, Acme');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => sessionOf(`show.titles["${guestId}"]`), { timeout: 30_000 }).toBe('"CTO, Acme"');

  // A guest may set only their own title: the server refuses anyone else's.
  const hostId = mongo(`print(db.users.findOne({email:"${E2E.email}"})._id.toHexString())`);
  const status = await guest.evaluate(async ({ api, id, hostId }) => {
    const token = localStorage.getItem('token');
    const r = await fetch(`${api}/api/sessions/${id}/show`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ type: 'title', userId: hostId, title: 'Not yours' }) });
    return r.status;
  }, { api: process.env.E2E_API_URL ?? 'https://localhost:8000', id: E2E.sessionId, hostId });
  expect(status).toBe(403);
  await g.ctx.close();
});

/** Opens Scenes > Edit and returns the editor dialog. */
async function openEditor(page: Page) {
  await page.getByRole('tab', { name: 'Scenes' }).click({ timeout: 60_000 });
  await page.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.getByRole('dialog', { name: /^Edit scene / });
  await expect(editor).toBeVisible({ timeout: 60_000 });
  return editor;
}

test('a limited producer gets only the tools the server allows, and the edits stay with this session', async ({ page: host, browser }) => {
  test.setTimeout(360_000);
  const since = Date.now();
  try {
    await signIn(host);
    const setupId = await makeSetup(host, 'E2E leftovers producer', [LIVE, BRB]);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"lo1",at:Date.now()}}})`);
    await hostEntersStudio(host);
    const p = await newPerson(browser);
    const producer = p.page;
    await producerJoins(producer, producerLink());

    // #2: no Add source, no quick adds, no crop, no new or copied scenes; the reason is said once.
    const editor = await openEditor(producer);
    await expect(editor.getByTestId('studio-edit-limited-chip')).toBeVisible();
    await expect(editor.getByTestId('studio-edit-limits')).toContainText('for this show only');
    await expect(editor.getByRole('button', { name: 'Add source' })).toHaveCount(0);
    await expect(editor.getByRole('button', { name: 'Add webcam' })).toHaveCount(0);
    await expect(editor.getByRole('button', { name: /Crop/ })).toHaveCount(0);
    await expect(editor.getByRole('button', { name: 'Add a blank scene' })).toHaveCount(0);
    await expect(editor.getByRole('button', { name: 'Add a source' })).toHaveCount(0);
    await expect(editor.getByRole('button', { name: 'Delete Show title' })).toHaveCount(0);
    await expect(editor.getByRole('region', { name: 'Mixer' })).toContainText('Sound levels stay as the host set them');
    await editor.getByRole('region', { name: 'Sources' }).getByRole('button', { name: 'Show title', exact: true }).click();
    const inspector = editor.getByTestId('limited-inspector');
    await expect(inspector).toBeVisible();
    await expect(editor.getByRole('complementary', { name: 'Properties' }).getByText('Filters', { exact: true })).toHaveCount(0);
    await producer.screenshot({ path: test.info().outputPath('limited-editor.png') });

    // #3: rewording saves for this session only; the stream shows it, the saved setup keeps the host's words.
    const text = inspector.getByRole('textbox', { name: 'Text' });
    await text.fill('Producer words');
    await text.blur();
    await expect.poll(() => sessionOf('sceneOverlay && s.sceneOverlay.patch.scenes.lo1.layers.words.words.text'), { timeout: 30_000 }).toBe('"Producer words"');
    expect(mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes[0].layers.find(l=>l.id==="words").props.text)`)).toBe('Saved words');
    await expect(editor.getByRole('status').filter({ hasText: 'Saved' }).first()).toBeVisible({ timeout: 30_000 });
    await editor.getByRole('button', { name: 'Back to the show', exact: true }).click();
    const hostView = await host.evaluate(async ({ api, id }) => {
      const token = localStorage.getItem('token');
      const r = await fetch(`${api}/api/sessions/${id}/scenes`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
      return (await r.json()) as { setup: { scenes: Array<{ id: string; layers: Array<{ id: string; props: Record<string, unknown> }> }> } };
    }, { api: process.env.E2E_API_URL ?? 'https://localhost:8000', id: E2E.sessionId });
    expect(hostView.setup.scenes[0].layers.find((l) => l.id === 'words')?.props.text, 'the session shows the producer words').toBe('Producer words');

    // The saved setup, which the next session starts from, still has the host's words (the end clears the patch: show-end-db check).
    expect(mongo(`print(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes[0].layers.find(l=>l.id==="words").props.text)`)).toBe('Saved words');
    await p.ctx.close();
  } finally {
    dropSetups(since);
  }
});

test('Go live lists only usable setups and edits scenes in the studio; the scene bar wraps', async ({ page: host }) => {
  test.setTimeout(300_000);
  const since = Date.now();
  try {
    await signIn(host);
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `w${i}`, name: `Scene number ${i + 1}`, layers: [L(`c${i}`, 'color', 'Back', { color: '#111111' }, { x: 0, y: 0, w: 100, h: 100 })] }));
    const setupId = await makeSetup(host, 'E2E many scenes', many);
    // A teammate's setup in the same workspace: listed in Setups, but not one this host can go live with.
    mongo(`const s=db.setups.findOne({_id:ObjectId("${setupId}")}); delete s._id; s.name="E2E teammate setup"; s.userId=new ObjectId(); s.isDefault=false; s.createdAt=new Date(); db.setups.insertOne(s)`);
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{live:{setupId:ObjectId("${setupId}"),sceneId:"w0",at:Date.now()}}})`);
    await hostEntersStudio(host);

    // #4: only the host's own setups, with one line for the rest.
    await host.getByRole('button', { name: 'Go live' }).first().click();
    const setups = host.getByRole('radiogroup', { name: 'Setup' });
    await expect(setups.getByRole('radio', { name: /E2E many scenes/ })).toBeVisible({ timeout: 30_000 });
    await expect(setups.getByRole('radio', { name: /E2E teammate setup/ })).toHaveCount(0);
    await expect(host.getByTestId('setups-hidden')).toContainText('a setup goes live from its owner’s studio');

    // #5: Edit scenes opens the studio's editor in this tab; closing it brings Go live back.
    await expect(host.getByRole('link', { name: /Edit scenes in a new tab/ })).toHaveCount(0);
    const pages = host.context().pages().length;
    await host.getByTestId('go-live-edit-scenes').click();
    const editor = host.getByRole('dialog', { name: /^Edit scene / });
    await expect(editor).toBeVisible({ timeout: 60_000 });
    expect(host.context().pages().length, 'no new tab').toBe(pages);
    await editor.getByRole('button', { name: 'Back to the show', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(host.getByRole('region', { name: 'Before you go live' })).toBeVisible({ timeout: 30_000 });
    await host.keyboard.press('Escape');

    // #7: twelve scenes in the Show panel: the bar wraps, nothing scrolls sideways, the last scene is on screen.
    await host.getByRole('tab', { name: 'Show' }).click();
    const bar = host.getByTestId('show-scene-bar');
    await expect(bar.getByRole('radio')).toHaveCount(12, { timeout: 30_000 });
    const overflow = await bar.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow, 'scene bar scrolls sideways').toBeLessThanOrEqual(1);
    const last = bar.getByRole('radio', { name: 'Scene number 12' });
    await expect(last).toBeInViewport();
    const box = await bar.boundingBox();
    const lastBox = await last.boundingBox();
    expect(Boolean(box && lastBox && lastBox.x + lastBox.width <= box.x + box.width + 1)).toBe(true);
    await last.click();
    await expect.poll(() => sessionOf('live.sceneId'), { timeout: 30_000 }).toBe('"w11"');
    await host.screenshot({ path: test.info().outputPath('show-scene-bar-wraps.png') });
  } finally {
    mongo(`db.setups.deleteMany({name:"E2E teammate setup"})`);
    dropSetups(since);
  }
});
