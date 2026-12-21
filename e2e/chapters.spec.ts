import { test, expect } from './support/test';
import { API_URL, E2E, mongo, signIn } from './support/helpers';

/**
 * Chapters in the Library (components/tape/library/TakeChapters.tsx): Cue's
 * draft appears under the player once a take has a transcript; rename and
 * remove a chapter; copy them as YouTube and Spotify timestamps; "Make again"
 * asks before it replaces edits; edits survive a reload; chapters go when the
 * take is deleted. The take and its transcript are written straight to the
 * database (no studio session, no transcription service) and removed after.
 * Moving a chapter to the player's time needs a playable file, so it is not
 * covered here.
 */

const TOPICS = [
  ["Let's talk about cooking fresh pasta at home.", 'Fresh pasta needs flour and eggs and a little olive oil.', 'You knead the pasta dough until the dough feels smooth.', 'Boil the fresh pasta in salted water for two minutes.'],
  ['What makes a bicycle chain wear out?', 'A bicycle chain stretches as the rivets inside the chain wear.', 'You measure the bicycle chain with a cheap chain gauge.', 'Replacing the chain early saves the cassette on your bicycle.'],
  ['Okay, the freelance tax return is the part everyone fears.', 'A freelance tax return starts with your income and your invoices.', 'Keep every receipt because expenses reduce the tax you owe.', 'File the tax return before the deadline to avoid interest.'],
];

/** A five minute take in the test account: three topics, 100 s each, as timed words. */
function seedTake(): { showId: string; recId: string } {
  const ids = mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const topics=${JSON.stringify(TOPICS)};
    const words=[]; let t=0;
    for (const topic of topics) { const until=t+100; let i=0; while (t<until) { for (const w of topic[i%topic.length].split(" ")) { words.push({start:Math.round(t*1000)/1000,end:Math.round((t+0.36)*1000)/1000,text:w}); t+=0.4; } t+=0.3; i++; } }
    const p=db.projects.insertOne({userId:u,name:"E2E chapters show",description:"",recordings:[],edits:[],exports:[],createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const r=db.recordings.insertOne({projectId:p,name:"Three topics",status:"ready",duration:Math.ceil(t),tracks:[],transcriptStatus:"completed",createdAt:new Date(),updatedAt:new Date()}).insertedId;
    db.transcripts.insertOne({recordingId:r,language:"en",duration:Math.ceil(t),translations:[],generatedAt:new Date(),fullText:"",words:words});
    print(p.toString()+" "+r.toString())`);
  const [showId, recId] = ids.split(' ');
  return { showId, recId };
}

const stored = (recId: string) => JSON.parse(mongo(`const s=db.chaptersets.findOne({recordingId:ObjectId("${recId}")}); print(JSON.stringify(s?{edited:s.edited,titles:s.chapters.map(c=>c.title),starts:s.chapters.map(c=>Math.round(c.startSec))}:null))`)) as { edited: boolean; titles: string[]; starts: number[] } | null;

test('chapters: draft, rename, remove, copy for YouTube and Spotify, make again, delete', async ({ page, context }) => {
  await signIn(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  mongo(`db.projects.find({name:"E2E chapters show"}).forEach(p=>{db.recordings.find({projectId:p._id}).forEach(r=>{db.transcripts.deleteMany({recordingId:r._id});db.chaptersets.deleteMany({recordingId:r._id})});db.recordings.deleteMany({projectId:p._id});db.projects.deleteOne({_id:p._id})})`); // leftovers
  const { showId, recId } = seedTake();
  try {
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    const chapters = page.getByRole('region', { name: 'Chapters' });
    const rows = chapters.locator('ol > li');

    // The draft: three topics, the first at 0:00, the others where the topic changes (1:40, 3:20).
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('0:00');
    await expect(rows.nth(1)).toContainText('What makes a bicycle chain wear out?');
    await expect(chapters.getByText('A first draft from the transcript')).toBeVisible();
    const draft = stored(recId)!;
    expect(draft.edited).toBe(false);
    expect(Math.abs(draft.starts[1] - 100)).toBeLessThanOrEqual(10);
    expect(Math.abs(draft.starts[2] - 200)).toBeLessThanOrEqual(10);
    await page.screenshot({ path: test.info().outputPath('chapters-draft.png') });

    // Copy: the text YouTube reads, then Spotify's layout.
    await chapters.getByRole('button', { name: 'Copy timestamps' }).click();
    const youtube = await page.evaluate(() => navigator.clipboard.readText());
    expect(youtube.split('\n')).toHaveLength(3);
    expect(youtube).toMatch(/^0:00 .+\n1:\d\d What makes a bicycle chain wear out\?\n3:\d\d .+$/);
    await chapters.getByLabel('Timestamp format').selectOption('spotify');
    await chapters.getByRole('button', { name: /Copy timestamps|Copied/ }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^\(00:00\) .+\n\(01:\d\d\) /);

    // Rename in place.
    await chapters.getByRole('button', { name: 'Edit' }).click();
    const first = chapters.getByLabel('Name of the chapter at 0:00');
    await first.fill('Fresh pasta');
    await first.press('Enter');
    await expect.poll(() => stored(recId)?.titles[0]).toBe('Fresh pasta');
    expect(stored(recId)?.edited).toBe(true);

    // An empty name is not saved.
    await first.fill('   ');
    await first.press('Enter');
    await expect(first).toHaveValue('Fresh pasta');

    // Remove the last one; with two left the list says players need three.
    await chapters.getByRole('button', { name: /^Remove the chapter/ }).last().click();
    await expect.poll(() => stored(recId)?.titles.length).toBe(2);

    // Make again asks first, and Keep mine keeps the edits.
    await chapters.getByRole('button', { name: 'Make again' }).click();
    await expect(chapters.getByText('This replaces your changes with a new draft.')).toBeVisible();
    await chapters.getByRole('button', { name: 'Keep mine' }).click();
    expect(stored(recId)?.titles).toEqual(['Fresh pasta', 'What makes a bicycle chain wear out?']);
    await chapters.getByRole('button', { name: 'Done' }).click();
    await expect(chapters.getByText('YouTube and Spotify only show chapters when there are 3 or more.')).toBeVisible();

    // Edits are still there after a reload, and the draft note is gone.
    await page.reload();
    await page.getByRole('tab', { name: 'Transcript' }).click();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Fresh pasta');
    await expect(chapters.getByText('A first draft from the transcript')).toHaveCount(0);

    // Replace brings Cue's draft back.
    await chapters.getByRole('button', { name: 'Edit' }).click();
    await chapters.getByRole('button', { name: 'Make again' }).click();
    await chapters.getByRole('button', { name: 'Replace' }).click();
    await expect.poll(() => stored(recId)?.edited).toBe(false);
    expect(stored(recId)?.titles).toEqual(draft.titles);
    await chapters.getByRole('button', { name: 'Done' }).click();
    await expect(rows).toHaveCount(3);

    // Deleting the take (to the Trash, then for good) removes its chapters.
    await page.getByTestId('session-more').click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'Move to Trash' }).click();
    // The take's own page is under /dashboard/library too: wait for the list it lands on once the move is done.
    await page.waitForURL(/\/dashboard\/library\?/);
    expect((await page.request.delete(`${API_URL}/api/trash/take/${recId}`)).ok()).toBe(true);
    await expect.poll(() => mongo(`print(db.chaptersets.countDocuments({recordingId:ObjectId("${recId}")}))`)).toBe('0');
  } finally {
    mongo(`db.transcripts.deleteMany({recordingId:ObjectId("${recId}")}); db.chaptersets.deleteMany({recordingId:ObjectId("${recId}")}); db.recordings.deleteOne({_id:ObjectId("${recId}")}); db.projects.deleteOne({_id:ObjectId("${showId}")})`);
  }
});

test('a short take has no chapters box', async ({ page }) => {
  await signIn(page);
  const ids = mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const p=db.projects.insertOne({userId:u,name:"E2E chapters short",description:"",recordings:[],edits:[],exports:[],createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const r=db.recordings.insertOne({projectId:p,name:"Short one",status:"ready",duration:12,tracks:[],transcriptStatus:"completed",createdAt:new Date(),updatedAt:new Date()}).insertedId;
    db.transcripts.insertOne({recordingId:r,language:"en",duration:12,translations:[],generatedAt:new Date(),fullText:"",words:[{start:0.2,end:0.6,text:"Welcome"},{start:0.7,end:1.0,text:"to"},{start:1.1,end:1.5,text:"the"},{start:1.6,end:2.0,text:"show."}]});
    print(p.toString()+" "+r.toString())`);
  const [showId, recId] = ids.split(' ');
  try {
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    await expect(page.getByRole('region', { name: 'Transcript' }).getByText('Welcome to the show.')).toBeVisible();
    await expect.poll(() => mongo(`const s=db.chaptersets.findOne({recordingId:ObjectId("${recId}")}); print(s?s.status:"")`)).toBe('too-short');
    await expect(page.getByRole('region', { name: 'Chapters' })).toHaveCount(0);
  } finally {
    mongo(`db.transcripts.deleteMany({recordingId:ObjectId("${recId}")}); db.chaptersets.deleteMany({recordingId:ObjectId("${recId}")}); db.recordings.deleteOne({_id:ObjectId("${recId}")}); db.projects.deleteOne({_id:ObjectId("${showId}")})`);
  }
});
