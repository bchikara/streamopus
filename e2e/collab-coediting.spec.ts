/**
 * Real-time collaboration in the editor, phase 1 (tracker collab-coediting;
 * frontend components/tape/edit/collab/, lib/edit/merge.ts; backend
 * services/editRoom.ts, socket/handlers/editRoomHandlers.ts).
 *
 * Three people in one team workspace, each in their own browser context:
 * the host (owner), Maya (editor) and Vic (viewer). The take is seeded with
 * a transcript and no media (the editor plays the take's length; captions
 * come from the words), so the spec needs no R2.
 * - presence: each sees the other's avatar, what they are doing and their
 *   playhead on the timeline
 * - the host hides a caption word and Maya's captions lose it without a reload
 * - both change captions at the same moment: both changes are stored; both
 *   change the format at the same moment: one is kept and the other person is
 *   told and can put theirs on top, nothing is lost silently
 * - Vic sees presence and live changes but cannot change anything, and the
 *   API refuses his save
 */
import { expect, test, type Browser, type BrowserContext, type Page } from './support/test';
import { E2E, E2E_PRODUCER_HASH, SIGNED_OUT, mongo } from './support/helpers';
import { API, api } from './support/editor';

const MAYA = { email: 'e2e-maya@test.local', name: 'Maya Collab' };
const VIC = { email: 'e2e-vic@test.local', name: 'Vic Viewer' };
const WS = '6b0c011a000000000000c001';
const SHOW = '6b0c011a000000000000c002';
const TAKE = '6b0c011a000000000000c003';
const WORDS = Array.from({ length: 24 }, (_, i) => `word${i}`);

function seed(): void {
  const words = JSON.stringify(WORDS.map((text, i) => ({ start: i * 0.8, end: i * 0.8 + 0.6, text, confidence: 0.99, speaker: 'A' })));
  mongo(`
    const now = new Date();
    const host = db.users.findOne({ email: "${E2E.email}" })._id;
    for (const [email, name] of [["${MAYA.email}", "${MAYA.name}"], ["${VIC.email}", "${VIC.name}"]]) {
      db.users.updateOne({ email }, { $set: { name, password: "${E2E_PRODUCER_HASH}", provider: "local", emailVerified: true, tokenVersion: 0, plan: "free", updatedAt: now }, $setOnInsert: { createdAt: now } }, { upsert: true });
    }
    const maya = db.users.findOne({ email: "${MAYA.email}" })._id, vic = db.users.findOne({ email: "${VIC.email}" })._id;
    db.workspaces.updateOne({ _id: ObjectId("${WS}") }, { $set: { name: "Collab team", ownerId: host, members: [{ userId: host, role: "owner" }, { userId: maya, role: "editor" }, { userId: vic, role: "viewer" }], updatedAt: now }, $setOnInsert: { createdAt: now } }, { upsert: true });
    db.projects.updateOne({ _id: ObjectId("${SHOW}") }, { $set: { userId: host, workspaceId: ObjectId("${WS}"), name: "Collab show", updatedAt: now }, $setOnInsert: { recordings: [], edits: [], exports: [], createdAt: now } }, { upsert: true });
    db.recordings.updateOne({ _id: ObjectId("${TAKE}") }, { $set: { projectId: ObjectId("${SHOW}"), userId: host, name: "Collab take", status: "ready", duration: 20, audioOnly: true, updatedAt: now }, $setOnInsert: { createdAt: now } }, { upsert: true });
    db.transcripts.updateOne({ recordingId: ObjectId("${TAKE}") }, { $set: { language: "en", words: ${words}, fullText: "${WORDS.join(' ')}", duration: 20, translations: [], speakers: [], generatedAt: now, updatedAt: now }, $unset: { wordsRev: "" }, $setOnInsert: { createdAt: now } }, { upsert: true });
    db.edits.deleteMany({ recordingId: ObjectId("${TAKE}") });
    print("ok")`);
}

async function signInAs(browser: Browser, email: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ storageState: SIGNED_OUT });
  const page = await ctx.newPage();
  // A production build exposes window.__cueSocket only with this flag set before the page loads (contexts/SocketContext.tsx).
  await page.addInitScript(() => { try { localStorage.setItem('cue:e2e-hooks', '1'); } catch { /* no storage */ } });
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill(email === E2E.email ? E2E.password : 'TestPass123');
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  return { ctx, page };
}

const opened = async (page: Page, id: string) => {
  await page.goto(`/dashboard/edit/${id}`);
  await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible({ timeout: 120_000 });
};
const captions = async (page: Page) => {
  await page.getByRole('tab', { name: 'Captions' }).click();
  await page.getByRole('group', { name: 'Style or text' }).getByRole('button', { name: 'Text' }).click();
  await expect(page.getByTestId('caption-line').first()).toBeVisible({ timeout: 30_000 });
};
const hideWord = async (page: Page, word: string) => {
  await page.getByRole('button', { name: `Fix “${word}”` }).click();
  await page.getByTestId('caption-word-fix').getByRole('button', { name: 'Hide word' }).click();
};
const saved = (page: Page) => expect(page.locator('[data-testid="edit-save"][data-save="saved"]')).toBeVisible();
const stored = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body as { edit: { rev: number; doc: { format: string; captions: { hidden?: Array<{ start: number }> } } } };

test('co-editing: presence, live captions, safe simultaneous saves, view only', async ({ browser }) => {
  test.setTimeout(600_000);
  seed();
  const host = await signInAs(browser, E2E.email);
  const maya = await signInAs(browser, MAYA.email);
  const vic = await signInAs(browser, VIC.email);
  const made = await api(host.page, 'POST', '/api/edits', { recordingId: TAKE, name: 'Collab edit' });
  const id = (made.body as { edit?: { id: string } }).edit?.id ?? '';
  expect(id).not.toBe('');
  try {
    // Presence: avatars, what each is doing, playheads on the timeline.
    await opened(host.page, id);
    await opened(maya.page, id);
    await expect(host.page.locator(`[data-testid="edit-peer"][data-name="${MAYA.name}"]`)).toBeVisible();
    await expect(maya.page.locator('[data-testid="edit-peer"][data-name="E2E Test Host"]')).toBeVisible();
    await captions(maya.page);
    await expect(host.page.getByTestId('edit-activity')).toHaveText('Maya is editing the captions');
    await expect(host.page.locator(`[data-testid="edit-peer-mark"][data-name="${MAYA.name}"]`)).toHaveCount(1);
    await host.page.screenshot({ path: test.info().outputPath('presence.png') });

    // A caption change appears for the other person without a reload.
    await captions(host.page);
    await expect(host.page.getByTestId('edit-activity')).toHaveText('Maya is also editing the captions');
    await hideWord(host.page, 'word3');
    await saved(host.page);
    await expect(maya.page.getByRole('button', { name: 'Fix “word3”' })).toHaveCount(0);
    await expect(maya.page.getByText('changed the captions')).toBeVisible();

    // Simultaneous saves of different caption words: both stored, both shown.
    await Promise.all([hideWord(host.page, 'word6'), hideWord(maya.page, 'word12')]);
    await Promise.all([saved(host.page), saved(maya.page)]);
    await expect.poll(async () => (await stored(host.page, id)).edit.doc.captions.hidden?.length ?? 0, { timeout: 20_000 }).toBe(3);
    for (const page of [host.page, maya.page]) {
      await expect(page.getByRole('button', { name: 'Fix “word6”' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Fix “word12”' })).toHaveCount(0);
    }

    // Simultaneous changes to the same part (the format): one is kept, the other is told and keeps theirs to hand.
    await host.page.getByRole('tab', { name: 'People' }).click();
    await maya.page.getByRole('tab', { name: 'People' }).click();
    await Promise.all([host.page.getByRole('radio', { name: '1:1' }).click(), maya.page.getByRole('radio', { name: '9:16' }).click()]);
    await Promise.all([saved(host.page), saved(maya.page)]);
    const clashes = async () => Number(await host.page.getByTestId('edit-clash').isVisible()) + Number(await maya.page.getByTestId('edit-clash').isVisible());
    await expect.poll(clashes, { timeout: 20_000 }).toBe(1);
    const loser = (await host.page.getByTestId('edit-clash').isVisible()) ? host.page : maya.page;
    const winner = loser === host.page ? maya.page : host.page;
    const kept = (await stored(host.page, id)).edit.doc.format;
    const mine = loser === host.page ? 'square' : 'portrait';
    expect(kept).not.toBe(mine);
    await loser.screenshot({ path: test.info().outputPath('clash.png') });
    await loser.getByRole('button', { name: 'Use mine' }).click();
    await saved(loser);
    await expect.poll(async () => (await stored(host.page, id)).edit.doc.format).toBe(mine);
    await expect(winner.getByRole('radio', { name: mine === 'square' ? '1:1' : '9:16' })).toHaveAttribute('aria-checked', 'true');

    // A viewer: sees who is here and live changes, cannot change anything.
    await opened(vic.page, id);
    await expect(vic.page.getByTestId('edit-view-only')).toBeVisible();
    await expect(vic.page.locator('[data-testid="edit-peer"]')).toHaveCount(2);
    await expect(host.page.locator(`[data-testid="edit-peer"][data-name="${VIC.name}"]`)).toBeVisible();
    await captions(vic.page);
    await hideWord(vic.page, 'word9');
    await expect(vic.page.getByText('You can view this edit, not change it.')).toBeVisible();
    await expect(vic.page.getByRole('button', { name: 'Fix “word9”' })).toBeVisible();
    const before = (await stored(host.page, id)).edit;
    const put = await api(vic.page, 'PUT', `/api/edits/${id}`, { rev: before.rev, name: 'Viewer was here' });
    expect(put.status).toBe(404);
    expect((await stored(host.page, id)).edit.rev).toBe(before.rev);
    await captions(host.page);
    await hideWord(host.page, 'word15');
    await expect(vic.page.getByRole('button', { name: 'Fix “word15”' })).toHaveCount(0);
    await vic.page.screenshot({ path: test.info().outputPath('view-only.png') });
  } finally {
    await api(host.page, 'DELETE', `/api/edits/${id}`);
    for (const p of [host, maya, vic]) await p.ctx.close();
  }
});

test('co-editing: the socket room refuses someone outside the workspace', async ({ browser }) => {
  seed();
  const outsider = await signInAs(browser, process.env.E2E_PRODUCER_EMAIL ?? 'e2e-producer@test.local');
  const host = await signInAs(browser, E2E.email);
  const made = await api(host.page, 'POST', '/api/edits', { recordingId: TAKE, name: 'Collab private' });
  const id = (made.body as { edit?: { id: string } }).edit?.id ?? '';
  try {
    await outsider.page.goto('/dashboard');
    const joined = await outsider.page.evaluate(async (editId) => {
      const s = (window as unknown as { __cueSocket?: { connected: boolean; emit: (e: string, d: unknown, cb: (a: unknown) => void) => void } }).__cueSocket;
      for (let i = 0; i < 50 && !s?.connected; i++) await new Promise((r) => setTimeout(r, 200));
      return new Promise((resolve) => s?.emit('edit:join', { editId }, resolve));
    }, id);
    expect((joined as { ok?: boolean }).ok).toBe(false);
    expect((await api(outsider.page, 'GET', `/api/edits/${id}/doc`)).status).toBe(404);
    expect(API).toBeTruthy();
  } finally {
    await api(host.page, 'DELETE', `/api/edits/${id}`);
    await outsider.ctx.close(); await host.ctx.close();
  }
});

/*
 * Phase 2 (lib/edit/cutMerge.ts, collabView.ts; collab/useFollow.ts, FollowFrame.tsx, PeerMarks.tsx;
 * backend services/editRoom.ts save log, utils/wordMerge.ts, services/editRoomWords.ts, services/review/reviewPresence.ts).
 * Two people in two browser contexts, plus a review page in a third:
 * - both cut different words at the same moment: both cuts are stored, each sees the other's cut marked in their colour
 * - a transcript correction by one shows for the other without a reload
 * - the paragraph each is in shows the other's name in the transcript
 * - clicking the other's avatar follows them (their panel opens here); a key press of one's own stops it
 * - after a drop, the reconnecting editor gets the save it missed (marked, and in the text)
 * - someone on the take's review page shows in the editor's presence list, and leaves it again
 */
const words = (page: Page) => page.getByTestId('transcript-words');
const word = (page: Page, i: number) => words(page).locator(`[data-w="${i}"]`);
const cutWord = async (page: Page, i: number) => { await word(page, i).click(); await page.keyboard.press('Delete'); };
const clipsOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body as { edit: { doc: { clips: Array<{ start: number; end: number }> } } };
const plays = (clips: Array<{ start: number; end: number }>, t: number) => clips.some((c) => t >= c.start && t < c.end);
const socketOf = (page: Page, how: 'disconnect' | 'connect') => page.evaluate((h) => {
  const s = (window as unknown as { __cueSocket?: { disconnect: () => void; connect: () => void } }).__cueSocket;
  if (h === 'disconnect') s?.disconnect(); else s?.connect();
}, how);

test('co-editing phase 2: merged cuts, live transcript fixes, section hints, follow, replay, review viewers', async ({ browser }) => {
  test.setTimeout(600_000);
  seed();
  const host = await signInAs(browser, E2E.email);
  const maya = await signInAs(browser, MAYA.email);
  const made = await api(host.page, 'POST', '/api/edits', { recordingId: TAKE, name: 'Collab phase 2' });
  const id = (made.body as { edit?: { id: string } }).edit?.id ?? '';
  expect(id).not.toBe('');
  let review: { ctx: BrowserContext; page: Page } | null = null;
  try {
    await opened(host.page, id);
    await opened(maya.page, id);
    for (const p of [host.page, maya.page]) {
      await p.getByRole('tab', { name: 'Transcript' }).click();
      await expect(word(p, 0)).toBeVisible({ timeout: 30_000 });
    }

    // Both cut at once: both cuts are stored (phase 1 kept only one), each sees the other's cut marked.
    await Promise.all([cutWord(host.page, 4), cutWord(maya.page, 14)]);
    await Promise.all([saved(host.page), saved(maya.page)]);
    await expect.poll(async () => { const c = (await clipsOf(host.page, id)).edit.doc.clips; return !plays(c, 4 * 0.8 + 0.3) && !plays(c, 14 * 0.8 + 0.3); }, { timeout: 20_000 }).toBe(true);
    for (const p of [host.page, maya.page]) {
      await expect(word(p, 4)).toHaveAttribute('data-state', 'removed');
      await expect(word(p, 14)).toHaveAttribute('data-state', 'removed');
    }
    await expect(host.page.locator(`[data-testid="edit-change-mark"][data-name="${MAYA.name}"]`).first()).toBeVisible();
    await host.page.screenshot({ path: test.info().outputPath('phase2-cut-mark.png') });

    // A transcript correction appears for the other editor live.
    await word(host.page, 7).dblclick();
    await host.page.getByTestId('correct-input').fill('seven');
    await host.page.getByTestId('correct-save').click();
    await expect(word(maya.page, 7)).toHaveText('seven', { timeout: 20_000 });
    await expect(maya.page.getByText('corrected “seven”')).toBeVisible();

    // Section hints: the other person's name on the paragraph they are in.
    await word(host.page, 10).click();
    await expect(maya.page.locator('[data-testid="transcript-peer"][data-name="E2E Test Host"]')).toBeVisible();

    // Follow: Maya follows the host; the host's panel opens for her; her own key press stops it.
    await maya.page.locator('[data-testid="edit-peer"][data-name="E2E Test Host"]').click();
    await expect(maya.page.locator('[data-testid="edit-follow"][data-name="E2E Test Host"]')).toBeVisible();
    await host.page.getByRole('tab', { name: 'Captions' }).click();
    await expect(maya.page.getByRole('tab', { name: 'Captions' })).toHaveAttribute('aria-selected', 'true');
    await maya.page.screenshot({ path: test.info().outputPath('phase2-follow.png') });
    await maya.page.keyboard.press('Escape');
    await expect(maya.page.getByTestId('edit-follow')).toHaveCount(0);

    // Replay: Maya drops; the host cuts meanwhile; back, she gets that save (marked, and in her text).
    await socketOf(maya.page, 'disconnect');
    await host.page.getByRole('tab', { name: 'Transcript' }).click();
    await cutWord(host.page, 20);
    await saved(host.page);
    await maya.page.getByRole('tab', { name: 'Transcript' }).click();
    await socketOf(maya.page, 'connect');
    await expect(word(maya.page, 20)).toHaveAttribute('data-state', 'removed', { timeout: 20_000 });
    await expect(maya.page.locator('[data-testid="edit-change-mark"][data-name="E2E Test Host"]').first()).toBeVisible();

    // Someone on the take's review page shows in the editor, then leaves it.
    const share = await api(host.page, 'POST', '/api/shares', { kind: 'take', id: TAKE, access: 'comment', expiresInDays: 1 });
    const url = String((share.body as { share?: { url?: string } }).share?.url ?? '');
    expect(url).toContain('/review/');
    const ctx = await browser.newContext({ storageState: SIGNED_OUT });
    review = { ctx, page: await ctx.newPage() };
    await review.page.goto(`/review/${url.split('/review/')[1]}`);
    await expect(review.page.getByTestId('review-title')).toBeVisible({ timeout: 60_000 });
    await expect(host.page.getByTestId('edit-viewer')).toHaveCount(1, { timeout: 30_000 });
    await host.page.screenshot({ path: test.info().outputPath('phase2-review-viewer.png') });
    await review.page.close();
    await expect(host.page.getByTestId('edit-viewer')).toHaveCount(0, { timeout: 30_000 });
  } finally {
    await api(host.page, 'DELETE', `/api/edits/${id}`);
    for (const p of [host, maya]) await p.ctx.close();
    await review?.ctx.close();
  }
});
