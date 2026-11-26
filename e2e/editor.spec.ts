import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * The editor (components/tape/edit, route /dashboard/edit/[id]) on real takes
 * of the test account: one with two people on camera, one with sound only.
 * Opens from the Library; removes a range and sees the edit close up; plays
 * across the cut with both people in step; undo and redo; split; brings the
 * removed part back from its cut point; rename and reload (everything was
 * saved); two tabs disagreeing ("Load the newer version" / "Keep mine").
 * No studio session is used: the takes already exist. Every edit made here is
 * named "E2E editor ..." and deleted at the end (and leftovers at the start).
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const NAME = 'E2E editor';

/** The newest ready take of the test account with two people, both on camera (`video`, 17 s or longer: the shorter video takes come from the lossless and mid-take refresh tests, whose pictures have gaps) or both sound only. */
function findTake(video: boolean): string {
  return mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const ps=db.projects.find({userId:u}).toArray().map(p=>p._id);
    let hit="";
    db.recordings.find({projectId:{$in:ps},status:"ready",duration:{$gte:${video ? 17 : 10},$lte:60}}).sort({createdAt:-1}).limit(120).forEach(r=>{
      if (hit) return;
      const ts=db.tracks.find({recordingId:r._id}).toArray();
      if (ts.some(t=>t.status!=="ready")) return;
      const who=[...new Set(ts.map(t=>String(t.participantId)))];
      const cams=ts.filter(t=>t.type==="video"&&t.sourceType!=="screen").length;
      const mics=new Set(ts.filter(t=>t.type==="audio").map(t=>String(t.participantId))).size;
      if (who.length===2 && mics===2 && cams===(${video}?2:0)) hit=r._id.toString();
    });
    print(hit)`);
}

type Reply = { status: number; body: { edit?: { id: string; rev: number; name: string; doc: { format: string; clips: Array<{ start: number; end: number }> } }; edits?: Array<{ id: string; name: string }> } | null };
const api = (page: Page, method: string, path: string, body?: unknown): Promise<Reply> => page.evaluate(async ([m, p, b, base]) => {
  const r = await fetch(`${base}${p}`, { method: m as string, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [method, path, body, API] as const);

async function removeTestEdits(page: Page, takeId: string): Promise<void> {
  const list = await api(page, 'GET', `/api/edits?recordingId=${takeId}`);
  for (const e of list.body?.edits ?? []) if (e.name.startsWith(NAME)) await api(page, 'DELETE', `/api/edits/${e.id}`);
}

const total = (page: Page) => page.getByTestId('edit-total').innerText();
const saved = (page: Page) => expect(page.locator('[data-testid="edit-save"][data-save="saved"]')).toBeVisible();
const editorUp = async (page: Page) => { await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible({ timeout: 120_000 }); await expect(page.getByTestId('edit-clip').first()).toBeVisible(); };
const clipBoxes = (page: Page) => page.getByTestId('edit-clip').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; }));
const seconds = (stamp: string) => { const [m, s] = stamp.split(':'); return Number(m) * 60 + Number(s); };

type Probe = { t: number; waiting: boolean; errors: number[] };
/** Samples the player every frame for `ms`: the clock, whether it is held, and each file's slip from the clock (ms). */
const watch = (page: Page, ms: number): Promise<Probe[]> => page.evaluate(async (span) => {
  const p = (window as unknown as { __cuePlayer: { time: number; getState(): { waiting: boolean }; probe(): Array<{ error: number }> } }).__cuePlayer;
  const out: Array<{ t: number; waiting: boolean; errors: number[] }> = [];
  const t0 = performance.now();
  while (performance.now() - t0 < span) { out.push({ t: p.time, waiting: p.getState().waiting, errors: p.probe().map((x) => x.error * 1000) }); await new Promise((r) => requestAnimationFrame(r)); }
  return out;
}, ms);

test('editor: open from the Library, cut, play across the cut in sync, undo, split, restore, saved across reload, two tabs', async ({ page, context }) => {
  await signIn(page);
  const takeId = findTake(true);
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await removeTestEdits(page, takeId);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  const length = made.body!.edit!.doc.clips[0].end;
  try {
    // The take's page offers the editor and opens the newest edit.
    await page.goto(`/dashboard/library/rec-${takeId}`);
    await page.getByRole('button', { name: 'Continue editing' }).click({ timeout: 60_000 });
    await page.waitForURL(new RegExp(`/dashboard/edit/${id}`), { timeout: 60_000 });
    await editorUp(page);
    await expect(page.locator('[data-seat]')).toHaveCount(2);
    expect(seconds(await total(page))).toBeCloseTo(length, 1);
    await expect.poll(() => page.evaluate(() => document.querySelectorAll('video').length)).toBeGreaterThanOrEqual(2);

    // Drag across the clip from 5 s to 8 s and delete: the edit is 3 s shorter and shows where the cut is.
    const [clip] = await clipBoxes(page);
    const x = (sec: number) => clip.left + (sec / length) * (clip.right - clip.left);
    await page.mouse.move(x(5), clip.top + 50);
    await page.mouse.down();
    await page.mouse.move(x(6.5), clip.top + 50, { steps: 5 });
    await page.mouse.move(x(8), clip.top + 50, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByTestId('edit-selection')).toContainText('selected (3.');
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('edit-clip')).toHaveCount(2);
    await expect(page.getByTestId('edit-cut')).toHaveCount(1);
    expect(seconds(await total(page))).toBeCloseTo(length - 3, 0);
    await expect(page.getByRole('button', { name: /^Undo Deleted 3\.\d s$/ })).toBeEnabled();
    await saved(page);
    const stored = (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!;
    expect(stored.doc.clips).toHaveLength(2);
    expect(stored.doc.clips[1].start - stored.doc.clips[0].end).toBeCloseTo(3, 0);
    const cutAt = stored.doc.clips[0].end;
    await page.screenshot({ path: test.info().outputPath('editor-cut.png') });

    // Play across the cut: the clock never stops for more than a moment, and the two cameras stay within a frame of each other.
    await page.evaluate((t) => (window as unknown as { __cuePlayer: { seek(t: number): void } }).__cuePlayer.seek(t), cutAt - 1.5);
    await page.waitForTimeout(600);
    await page.keyboard.press('Space');
    const samples = await watch(page, 3500);
    await page.keyboard.press('Space');
    expect(samples[samples.length - 1].t).toBeGreaterThan(cutAt + 0.8); // it crossed the cut and kept going
    const running = samples.filter((s) => !s.waiting && s.t > cutAt - 1.2);
    expect(samples.filter((s) => s.waiting).length).toBeLessThan(samples.length * 0.25);
    // probe order: person 1 camera, person 1 voice, person 2 camera, person 2 voice
    expect(Math.max(...running.map((s) => Math.abs(s.errors[0] - s.errors[2])))).toBeLessThan(80);
    expect(Math.max(...running.map((s) => Math.abs(s.errors[1] - s.errors[3])))).toBeLessThan(80);
    expect(Math.max(...running.flatMap((s) => s.errors.map(Math.abs)))).toBeLessThan(250);

    // Undo brings the length back; redo removes it again.
    await page.keyboard.press('ControlOrMeta+z');
    expect(seconds(await total(page))).toBeCloseTo(length, 1);
    await expect(page.getByTestId('edit-cut')).toHaveCount(0);
    await page.keyboard.press('Shift+ControlOrMeta+z');
    await expect(page.getByTestId('edit-cut')).toHaveCount(1);

    // Split at the playhead (S) makes a third clip without changing the length.
    const before = seconds(await total(page));
    await page.keyboard.press('Home');
    for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('s');
    await expect(page.getByTestId('edit-clip')).toHaveCount(3);
    expect(seconds(await total(page))).toBeCloseTo(before, 1);

    // The cut point says what was removed and brings it back.
    await page.getByTestId('edit-cut').click();
    const card = page.getByRole('dialog', { name: 'Removed part' });
    await expect(card).toContainText('removed');
    await card.getByRole('button', { name: 'Bring it back' }).click();
    await expect(page.getByTestId('edit-cut')).toHaveCount(0);
    expect(seconds(await total(page))).toBeCloseTo(length, 1);

    // Rename, then reload: the name, the split and the restored length were all saved.
    await page.getByRole('button', { name: `Rename ${NAME}` }).click();
    await page.getByLabel('Edit name').fill(`${NAME} renamed`);
    await page.getByLabel('Edit name').press('Enter');
    await saved(page);
    await page.reload();
    await editorUp(page);
    await expect(page.getByText(`${NAME} renamed`, { exact: true })).toBeVisible();
    await expect(page.getByTestId('edit-clip')).toHaveCount(2);
    expect(seconds(await total(page))).toBeCloseTo(length, 1);

    // A second tab changes the edit; this tab's next change is not saved until the person picks.
    const other = await context.newPage();
    await other.goto(`/dashboard/edit/${id}`);
    await editorUp(other);
    await other.getByRole('radio', { name: '1:1' }).click();
    await expect(other.locator('[data-testid="edit-save"][data-save="saved"]')).toBeVisible();
    await page.getByRole('radio', { name: '9:16' }).click();
    await expect(page.getByText('This edit was changed in another tab')).toBeVisible();
    await expect(page.getByTestId('edit-save')).toHaveText('Not saved: changed elsewhere');
    await page.screenshot({ path: test.info().outputPath('editor-conflict.png') });
    await page.getByRole('button', { name: 'Keep mine' }).click();
    await saved(page);
    expect((await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc.format).toBe('portrait');
    // The other tab is now the stale one: it loads the newer version.
    await other.getByRole('radio', { name: '16:9' }).click();
    await expect(other.getByText('This edit was changed in another tab')).toBeVisible();
    await other.getByRole('button', { name: 'Load the newer version' }).click();
    await editorUp(other);
    await expect(other.getByRole('radio', { name: '9:16' })).toHaveAttribute('aria-checked', 'true');
    await other.close();
  } finally {
    await removeTestEdits(page, takeId);
  }
});

test('editor: a take with sound only shows voice tiles, plays, and mutes a person', async ({ page }) => {
  await signIn(page);
  const takeId = findTake(false);
  test.skip(!takeId, 'the test account has no two-person audio-only take (run audio-only.spec.ts first)');
  await removeTestEdits(page, takeId);
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: `${NAME} audio` });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  try {
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    await expect(page.locator('[data-seat]')).toHaveCount(2);
    expect(await page.evaluate(() => document.querySelectorAll('video').length)).toBe(0);
    await expect(page.getByRole('button', { name: /^Hide / })).toHaveCount(0); // nothing to hide without a picture

    await page.keyboard.press('Space');
    const samples = await watch(page, 2500);
    await page.keyboard.press('Space');
    expect(samples[samples.length - 1].t).toBeGreaterThan(1.5);
    expect(Math.max(...samples.filter((s) => !s.waiting && s.t > 0.3).map((s) => Math.abs(s.errors[0] - s.errors[1])))).toBeLessThan(80);

    const person = page.getByTestId('edit-person').first();
    await person.getByRole('button', { name: /^Mute / }).click();
    await expect(person.getByRole('button', { name: /^Unmute / })).toHaveAttribute('aria-pressed', 'true');
    await saved(page);
    const people = (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as { people: Record<string, { muted?: boolean }> };
    expect(Object.values(people.people).filter((p) => p.muted)).toHaveLength(1);
    await page.screenshot({ path: test.info().outputPath('editor-audio-only.png') });
  } finally {
    await removeTestEdits(page, takeId);
  }
});
