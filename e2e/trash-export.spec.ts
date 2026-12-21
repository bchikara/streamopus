import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { API_URL, E2E, mongo, signIn } from './support/helpers';

/**
 * Trash and "Download all my content" in the real app:
 *  - a take deleted from its session page goes to the Trash (its review link closes until Restore) (Undo offered), shows in Library > Trash with
 *    30 days left, comes back with Restore, and is gone with Delete forever, stored file included;
 *  - the 30-day purge, through the dev time hook (POST /api/dev/time/trash-purge {aheadDays});
 *  - Settings > Privacy & data > Download all my content: the job runs, an email arrives in the outbox,
 *    and the download is a valid zip with the manifest and the take's track in it.
 * Needs the stack's storage env (R2_*) to put a real file behind the take, and EMAIL_OUTBOX_DIR when
 * the backend's outbox is not backend/.outbox. Every row and file it makes is removed.
 */

const S3 = path.join(__dirname, 'support/s3-object.cjs');
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.join(__dirname, '../backend/.outbox');
const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const stored = (key: string) => execFileSync('node', [S3, 'head', key], { encoding: 'utf8' }).trim();

/** A show with one take and one stored camera track; returns the ids and the file's key. */
function makeTake(name: string): { show: string; take: string; key: string } {
  const key = `uploads/e2e-trash/${Date.now()}-${Math.round(Math.random() * 1e6)}.webm`;
  execFileSync('node', [S3, 'put', key, '4096']);
  const out = mongo(`
    const u=${user()}; const now=new Date();
    const show=db.projects.insertOne({userId:u,name:"${name} show",recordings:[],edits:[],exports:[],createdAt:now,updatedAt:now}).insertedId;
    const take=db.recordings.insertOne({projectId:show,name:"${name}",duration:12,status:"ready",tracks:[],participants:[],trackIds:[],createdAt:now,updatedAt:now}).insertedId;
    db.projects.updateOne({_id:show},{$set:{recordings:[take]}});
    db.tracks.insertOne({recordingId:take,participantId:u,type:"video",sourceType:"camera",sourceName:"E2E Cam",status:"ready",s3Key:"${key}",size:4096,createdAt:now,updatedAt:now});
    print(show.toString()+" "+take.toString());`);
  const [show, take] = out.split(' ');
  return { show, take, key };
}

function dropShow(show: string): void {
  mongo(`const s=ObjectId("${show}"); const r=db.recordings.find({projectId:s}).toArray().map(x=>x._id); db.tracks.deleteMany({recordingId:{$in:r}}); db.edits.deleteMany({projectId:s}); db.recordings.deleteMany({projectId:s}); db.projects.deleteOne({_id:s});`);
}

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  return page.evaluate(async ({ method, url, body, base }) => {
    const r = await fetch(`${base}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, { method, url, body, base: API_URL });
}

test('delete a take, restore it, then delete it forever', async ({ page }) => {
  await signIn(page);
  const t = makeTake('E2E trash take');
  try {
    // A review link on the take: closed while the take is in the Trash, open again after Restore.
    const made = await api(page, 'POST', '/api/shares', { kind: 'take', id: t.take, access: 'comment', expiresInDays: 7 });
    const token = String((made.body.share as { url?: string } | undefined)?.url ?? '').split('/').pop() ?? '';
    const review = async () => (await page.request.get(`${API_URL}/api/review/${token}`)).status();
    expect(made.status).toBe(201);
    expect(await review()).toBe(200);
    await page.goto(`/dashboard/library/rec-${t.take}`);
    await page.getByTestId('session-more').click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'Move to Trash' }).click();
    await page.waitForURL(/\/dashboard\/library\?show=.*trashed=/);
    await expect(page.getByRole('status').filter({ hasText: 'Moved the take to the Trash' })).toBeVisible();
    await expect(page.getByText('E2E trash take', { exact: true })).toHaveCount(0);
    expect(mongo(`print(db.recordings.findOne({_id:ObjectId("${t.take}")}).deletedAt instanceof Date)`)).toBe('true');
    expect(stored(t.key)).toBe('4096');
    expect(await review()).toBe(410);

    await page.getByRole('button', { name: 'Open Trash' }).click();
    const row = page.getByTestId(`trash-row-${t.take}`);
    await expect(row).toContainText('Deletes in 30 days');
    await expect(page.getByText(/still count toward your storage/)).toBeVisible();
    await row.getByRole('button', { name: 'Restore E2E trash take' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Restored “E2E trash take”' })).toBeVisible();
    expect(mongo(`print(db.recordings.countDocuments({_id:ObjectId("${t.take}"),deletedAt:null}))`)).toBe('1');
    expect(await review()).toBe(200);
    await page.goto('/dashboard/library');
    await expect(page.getByText('E2E trash take').first()).toBeVisible();

    expect((await api(page, 'DELETE', `/api/recordings/${t.take}`)).status).toBe(200);
    await page.goto('/dashboard/library?tab=trash');
    await page.getByTestId(`trash-row-${t.take}`).getByRole('button', { name: 'Delete E2E trash take forever' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete forever' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'was deleted forever' })).toBeVisible();
    expect(mongo(`print(db.recordings.countDocuments({_id:ObjectId("${t.take}")}))`)).toBe('0');
    expect(mongo(`print(db.tracks.countDocuments({recordingId:ObjectId("${t.take}")}))`)).toBe('0');
    expect(await review()).toBe(404);
    await expect.poll(() => stored(t.key)).toBe('missing');
  } finally {
    dropShow(t.show);
  }
});

test('the Trash purges itself after 30 days (time hook)', async ({ page }) => {
  await signIn(page);
  const t = makeTake('E2E expiring take');
  try {
    expect((await api(page, 'DELETE', `/api/recordings/${t.take}`)).status).toBe(200);
    const early = await api(page, 'POST', '/api/dev/time/trash-purge', { aheadDays: 29 });
    expect(early.status).toBe(200);
    expect(mongo(`print(db.recordings.countDocuments({_id:ObjectId("${t.take}")}))`)).toBe('1');
    const due = await api(page, 'POST', '/api/dev/time/trash-purge', { aheadDays: 31 });
    expect(Number(due.body.takes)).toBeGreaterThanOrEqual(1);
    expect(mongo(`print(db.recordings.countDocuments({_id:ObjectId("${t.take}")}))`)).toBe('0');
    await expect.poll(() => stored(t.key)).toBe('missing');
  } finally {
    dropShow(t.show);
  }
});

test('download all my content: job, email, then a valid zip with a manifest', async ({ page }) => {
  await signIn(page);
  const t = makeTake('E2E export take');
  const started = Date.now();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-export-'));
  try {
    mongo(`db.contentexports.deleteMany({userId:${user()}})`);
    await page.goto('/dashboard/settings?s=privacy');
    await page.getByRole('button', { name: 'Download all my content' }).click();
    await expect(page.getByTestId('download-content').getByRole('status')).toContainText(/Downloads work for 7 more days/, { timeout: 180_000 });

    await expect.poll(() => fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json') && fs.statSync(path.join(OUTBOX, f)).mtimeMs >= started)
      .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string; subject: string })
      .filter((m) => m.to === E2E.email && /ready to download/.test(m.subject)).length : 0, { timeout: 30_000 }).toBe(1);

    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-content').getByRole('button', { name: /^Download cue-content-/ }).first().click()]);
    const file = path.join(dir, 'export.zip');
    await download.saveAs(file);
    const list = execFileSync('unzip', ['-l', file], { encoding: 'utf8' });
    expect(list).toContain('manifest.json');
    expect(list).toContain('README.txt');
    execFileSync('unzip', ['-tq', file]);
    const manifest = JSON.parse(execFileSync('unzip', ['-p', file, 'manifest.json'], { encoding: 'utf8' })) as { format: string; files: Array<{ path: string; recordingId?: string }> };
    expect(manifest.format).toBe('cue-content-export');
    const track = manifest.files.find((f) => f.recordingId === t.take && /tracks\/E2E_Cam-video\.webm$/.test(f.path));
    expect(track).toBeTruthy();
    expect(execFileSync('unzip', ['-p', file, track!.path]).length).toBe(4096);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    dropShow(t.show);
  }
});
