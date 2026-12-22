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
 *  - (agent-soft-delete) a show, a meeting, a memory item and a scheduled post go to the same Trash:
 *    hidden at once, Undo in the toast right after the delete, listed in Library > Trash with Restore
 *    and Delete forever; a restored post is back in Publish as scheduled;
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

/** A meeting the e2e user hosted, with one memory item from it and one note of their own. */
function makeMeeting(name: string): { meeting: string; memory: string; note: string } {
  const out = mongo(`
    const u=${user()}; const now=new Date();
    const m=db.meetings.insertOne({sessionId:new ObjectId(),userId:u,name:"${name}",status:"ended",startedAt:new Date(now-3600000),endedAt:now,paused:false,notesOn:true,pauses:[],optedOut:[],people:[],lines:[],sharedWith:[],reminders:[],memoryOff:[],memoryOn:[],unremembered:[],deletedAt:null,createdAt:now,updatedAt:now}).insertedId;
    const mem=db.meetingmemories.insertOne({userId:u,meetingId:m,kind:"decision",text:"E2E ship Friday",key:"e2e-d1",source:"auto",forgotten:false,about:[],meetingName:"${name}",deletedAt:null,createdAt:now,updatedAt:now}).insertedId;
    const note=db.meetingmemories.insertOne({userId:u,kind:"note",text:"E2E call Ana",source:"manual",forgotten:false,about:[],deletedAt:null,createdAt:now,updatedAt:now}).insertedId;
    print(m.toString()+" "+mem.toString()+" "+note.toString());`);
  const [meeting, memory, note] = out.split(' ');
  return { meeting, memory, note };
}

const inTrash = (coll: string, id: string) => mongo(`print(db.${coll}.findOne({_id:ObjectId("${id}")}).deletedAt instanceof Date)`);

test('a show, a meeting and a memory item go to the Trash, with Undo, Restore and Delete forever', async ({ page }) => {
  await signIn(page);
  const t = makeTake('E2E soft show take');
  const m = makeMeeting('E2E soft meeting');
  try {
    // Show: deleted through the API, hidden at once, restored from Library > Trash.
    const del = await api(page, 'DELETE', `/api/projects/${t.show}`);
    expect(del.status).toBe(200);
    expect((del.body.trashed as { kind?: string } | undefined)?.kind).toBe('show');
    expect(inTrash('projects', t.show)).toBe('true');
    expect((await api(page, 'GET', `/api/projects/${t.show}/activity`)).status).toBe(404);
    await page.goto('/dashboard/library?tab=trash');
    const showRow = page.getByTestId(`trash-row-${t.show}`);
    await expect(showRow).toContainText('Show');
    await expect(showRow).toContainText('Deletes in 30 days');
    await showRow.getByRole('button', { name: 'Restore E2E soft show take show' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'It is back in the Library' })).toBeVisible();
    expect(inTrash('projects', t.show)).toBe('false');

    // Meeting: deleted from its page, Undo in the toast brings it back with its memory.
    await page.goto(`/dashboard/library/meeting/${m.meeting}`);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await page.waitForURL(/tab=meetings/);
    expect(inTrash('meetings', m.meeting)).toBe('true');
    expect(inTrash('meetingmemories', m.memory)).toBe('true');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Restored “E2E soft meeting”.')).toBeVisible();
    expect(inTrash('meetings', m.meeting)).toBe('false');
    expect(inTrash('meetingmemories', m.memory)).toBe('false');

    // Memory item: forgotten, then deleted forever from the Trash.
    expect((await api(page, 'DELETE', `/api/meetings/memory/${m.note}`)).status).toBe(200);
    await page.goto('/dashboard/library?tab=trash');
    const noteRow = page.getByTestId(`trash-row-${m.note}`);
    await expect(noteRow).toContainText('Memory item');
    await noteRow.getByRole('button', { name: 'Delete E2E call Ana forever' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete forever' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'was deleted forever' })).toBeVisible();
    expect(mongo(`print(db.meetingmemories.countDocuments({_id:ObjectId("${m.note}")}))`)).toBe('0');
  } finally {
    dropShow(t.show);
    mongo(`const m=ObjectId("${m.meeting}"); db.meetings.deleteOne({_id:m}); db.meetingmemories.deleteMany({$or:[{meetingId:m},{_id:ObjectId("${m.note}")}]});`);
  }
});

test('a scheduled post deleted in Publish comes back with Undo, still scheduled', async ({ page }) => {
  await signIn(page);
  const post = mongo(`
    const u=${user()}; const usr=db.users.findOne({_id:u}); const ws=usr.currentWorkspaceId || db.workspaces.findOne({personalOf:u})._id; const now=new Date();
    print(db.socialposts.insertOne({workspaceId:ws,userId:u,accountId:new ObjectId(),platform:"youtube",accountName:"E2E channel",projectId:new ObjectId(),source:{kind:"clip",id:new ObjectId(),name:"E2E soft post"},status:"scheduled",scheduledAt:new Date(Date.now()+5*86400000),progress:0,jobSeq:0,deletedAt:null,createdAt:now,updatedAt:now}).insertedId.toString());`);
  try {
    await page.goto('/dashboard/publish');
    await page.getByTestId(`post-delete-${post}`).click();
    await expect(page.getByText('Moved the post to the Trash.')).toBeVisible();
    expect(inTrash('socialposts', post)).toBe('true');
    await expect(page.locator(`[data-post-id="${post}"]`)).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Restored the post.')).toBeVisible();
    expect(mongo(`print(db.socialposts.findOne({_id:ObjectId("${post}")}).status)`)).toBe('scheduled');
    expect(inTrash('socialposts', post)).toBe('false');
    await expect(page.locator(`[data-post-id="${post}"]`)).toHaveCount(1);
  } finally {
    mongo(`db.socialposts.deleteOne({_id:ObjectId("${post}")})`);
  }
});
