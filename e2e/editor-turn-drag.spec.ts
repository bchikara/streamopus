import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, mongo, signIn } from './support/helpers';
import { api, removeEditsNamed, saved } from './support/editor';

/**
 * Moving a whole paragraph of the editor's transcript (components/tape/edit/transcript/useTurnDrag.ts,
 * TurnRow grip, lib/edit/turnMove.ts) on the test account's take with the most words:
 * - hovering a paragraph shows its grip; dragging the third paragraph's grip above the first shows a
 *   drop line between paragraphs, letting go moves its media (one undo step "Moved a paragraph", the
 *   edit as long as before, a "plays at" tag in the text, the clips reordered on the server);
 * - undo gives back the single clip;
 * - a click on a grip selects the paragraph; Alt+Shift+Up moves it above the one before (by play
 *   order), Alt+Shift+Down brings it back; each is one undo step;
 * - Escape during a drag cancels it (nothing changes).
 * Every edit made here is named "E2E turn drag" and deleted at the end.
 */

const NAME = 'E2E turn drag';

function findTake(): string {
  return mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const ps=db.projects.find({userId:u}).toArray().map(p=>p._id);
    const recs=db.recordings.find({projectId:{$in:ps}},{_id:1}).toArray().map(r=>r._id);
    let best="",n=0;
    db.transcripts.find({recordingId:{$in:recs}},{recordingId:1,words:1}).forEach(t=>{
      if (t.words.length<=n || db.tracks.countDocuments({recordingId:t.recordingId,status:{$ne:"ready"}})>0 || db.tracks.countDocuments({recordingId:t.recordingId})===0) return;
      n=t.words.length; best=t.recordingId.toString();
    });
    print(best)`);
}

type Clip = { start: number; end: number };
const clipsOf = async (page: Page, id: string): Promise<Clip[]> => ((await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as { clips: Clip[] }).clips;
const seconds = (stamp: string) => stamp.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
const total = async (page: Page) => seconds(await page.getByTestId('edit-total').innerText());
const turn = (page: Page, i: number) => page.locator(`[data-testid="transcript-turn"][data-row="${i}"]`);
const status = (page: Page) => page.getByTestId('transcript-status');

async function dragGrip(page: Page, from: number, to: number, cancel = false): Promise<void> {
  await turn(page, from).hover();
  const grip = turn(page, from).getByTestId('transcript-turn-grip');
  await expect(grip).toBeVisible();
  // A long paragraph's header (and its grip) can sit above the panel's view after hovering its middle.
  await grip.hover();
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2 + 10, { steps: 2 });
  // The target may be scrolled out of the short transcript panel: hold the pointer at the top edge
  // (the panel scrolls itself) until the target paragraph's top is inside, then point at it.
  const box = (await page.getByTestId('transcript-words').boundingBox())!;
  const inView = async () => (await turn(page, to).count()) > 0 && ((await turn(page, to).boundingBox())?.y ?? -1) >= box.y - 1;
  if (!(await inView())) {
    await page.mouse.move(g.x + g.width / 2, box.y + 6, { steps: 10 });
    await expect.poll(inView, { timeout: 30_000 }).toBe(true);
  }
  const t = (await turn(page, to).boundingBox())!;
  await page.mouse.move(t.x + t.width / 2, t.y + 4, { steps: 10 });
  await expect(page.getByTestId('transcript-turn-drop')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath(cancel ? 'turn-drag-cancel.png' : 'turn-drag.png') });
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up();
}

test('editor transcript: drag a whole paragraph by its grip, move one by the keyboard, undo', async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  const takeId = findTake();
  test.skip(!takeId, 'the test account has no take with a transcript');
  await removeEditsNamed(page, takeId, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  try {
    await page.goto(`/dashboard/edit/${id}`);
    await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible({ timeout: 120_000 });
    await page.getByRole('tab', { name: 'Transcript' }).click();
    await expect(turn(page, 2)).toBeVisible({ timeout: 60_000 });
    const full = await total(page);

    // Escape cancels a drag.
    await dragGrip(page, 2, 0, true);
    await expect(page.getByTestId('transcript-turn-drop')).toHaveCount(0);
    expect(await clipsOf(page, id)).toHaveLength(1);

    // Drag the third paragraph above the first.
    await dragGrip(page, 2, 0);
    await expect(status(page)).toContainText('Moved a paragraph');
    await expect(page.getByTestId('transcript-jump').first()).toBeVisible();
    expect(await total(page)).toBe(full);
    await saved(page);
    const clips = await clipsOf(page, id);
    expect(clips.length).toBeGreaterThanOrEqual(3);
    // The moved paragraph plays first: the first clip starts later in the take than the second.
    expect(clips[0].start).toBeGreaterThan(clips[1].start);
    await page.keyboard.press('ControlOrMeta+z');
    await saved(page);
    expect(await clipsOf(page, id)).toHaveLength(1);

    // Keyboard: the grip selects the paragraph, Alt+Shift+Up moves it, Alt+Shift+Down brings it back.
    await turn(page, 1).hover();
    await turn(page, 1).getByTestId('transcript-turn-grip').click();
    await page.keyboard.press('Alt+Shift+ArrowUp');
    await expect(status(page)).toContainText('Moved a paragraph up');
    await saved(page);
    expect((await clipsOf(page, id)).length).toBeGreaterThanOrEqual(2);
    await page.keyboard.press('Alt+Shift+ArrowDown');
    await expect(status(page)).toContainText('Moved a paragraph down');
    await expect(page.getByTestId('transcript-jump')).toHaveCount(0);
    expect(await total(page)).toBe(full);
    await page.keyboard.press('Alt+Shift+ArrowUp');
    await saved(page);
    await page.keyboard.press('ControlOrMeta+z');
    await saved(page);
    await expect(page.getByTestId('transcript-jump')).toHaveCount(0);
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
