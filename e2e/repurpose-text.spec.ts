import { execFileSync } from 'node:child_process';
import { test, expect } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Show notes, blog, newsletter and posts in the Library
 * (components/tape/library/repurpose/TakeRepurpose.tsx) on a server with no
 * ANTHROPIC_API_KEY: the API answers GET with available:false and AI writing
 * with 503 `ai-unavailable`; the card shows the calm not-set-up line, no
 * "Write with AI" button and no alert; "Build a starter" writes show notes
 * without AI from the transcript (summary, chapters with timestamps, the link
 * said out loud); an edit is saved and survives a reload; the starter comes
 * back from Earlier versions; an X thread starter shows post counts; .md and
 * .txt download; the notes go into a podcast episode made from the take.
 * The take, transcript, podcast and episode are written straight to the
 * database and removed after. With a key set this spec is skipped.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const NAME = 'E2E repurpose show';

const TOPICS = [
  ['Today we talk about sourdough bread baking at home.', 'Sourdough bread needs a healthy starter and a lot of patience.', 'Feed the sourdough starter twice a day so the starter stays strong.', 'The full sourdough recipe is at breadclub.com/sourdough for everyone.'],
  ['Now the second part is all about cast iron dutch ovens.', 'A dutch oven traps steam so the crust of the loaf gets crisp.', 'Preheat the cast iron dutch oven for forty five minutes first.', 'Never put a cold dutch oven into a hot kitchen oven.'],
  ['Finally let us talk about storing bread so it stays fresh.', 'Store bread in a linen bag and never in the fridge.', 'Frozen bread slices toast well straight from the freezer.', 'Stale bread makes the best breadcrumbs and croutons.'],
];

/** A five minute take with three topics (so chapters are found) as timed words, a podcast and an episode made from it. */
function seed(): { recId: string; episodeId: string } {
  const out = mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const topics=${JSON.stringify(TOPICS)};
    const words=[]; let t=0;
    for (const topic of topics) { const until=t+100; let i=0; while (t<until) { for (const w of topic[i%topic.length].split(" ")) { words.push({start:Math.round(t*1000)/1000,end:Math.round((t+0.36)*1000)/1000,text:w}); t+=0.4; } t+=0.3; i++; } }
    const p=db.projects.insertOne({userId:u,name:"${NAME}",description:"",recordings:[],edits:[],exports:[],createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const r=db.recordings.insertOne({projectId:p,name:"Bread at home",status:"ready",duration:Math.ceil(t),tracks:[],transcriptStatus:"completed",createdAt:new Date(),updatedAt:new Date()}).insertedId;
    db.transcripts.insertOne({recordingId:r,language:"en",duration:Math.ceil(t),translations:[],generatedAt:new Date(),fullText:"",words:words});
    const pod=db.podcasts.insertOne({userId:u,slug:"e2e-repurpose-"+r.toString(),guid:"e2e-repurpose-"+r.toString(),title:"${NAME} podcast",author:"",description:"",category:"",language:"en",explicit:false,type:"episodic",locked:true,createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const e=db.podcastepisodes.insertOne({podcastId:pod,userId:u,guid:"e2e-repurpose-ep-"+r.toString(),title:"Episode 1: Bread",notes:"",status:"draft",source:{kind:"take",id:r},media:{state:"preparing"},chapters:[],downloads:0,createdAt:new Date(),updatedAt:new Date()}).insertedId;
    print(r.toString()+" "+e.toString())`);
  const [recId, episodeId] = out.split(' ');
  return { recId, episodeId };
}

const cleanup = (): void => {
  mongo(`db.projects.find({name:"${NAME}"}).forEach(p=>{db.recordings.find({projectId:p._id}).forEach(r=>{db.transcripts.deleteMany({recordingId:r._id});db.chaptersets.deleteMany({recordingId:r._id});db.repurposedrafts.deleteMany({recordingId:r._id})});db.recordings.deleteMany({projectId:p._id});db.projects.deleteOne({_id:p._id})});
    db.podcasts.find({title:"${NAME} podcast"}).forEach(p=>{db.podcastepisodes.deleteMany({podcastId:p._id});db.podcasts.deleteOne({_id:p._id})})`);
};

const storedBody = (recId: string, kind: string): string => mongo(`const d=db.repurposedrafts.findOne({recordingId:ObjectId("${recId}"),kind:"${kind}"}); print(d?d.body:"")`);

test('show notes and posts: not set up without an AI key, starter without AI, edit, versions, download, episode', async ({ page }) => {
  await signIn(page);
  cleanup();
  const { recId, episodeId } = seed();
  try {
    const got = await page.request.get(`${API}/api/recordings/${recId}/repurpose`);
    const body = (await got.json()) as { success: boolean; available: boolean; drafts: unknown[]; episodes: Array<{ id: string }> };
    test.skip(body.available, 'This server has an AI key; the not-set-up state does not apply.');
    expect(body).toMatchObject({ success: true, available: false, drafts: [] });
    expect(body.episodes.map((e) => e.id)).toEqual([episodeId]);

    const ai = await page.request.post(`${API}/api/recordings/${recId}/repurpose/blog/generate`, { data: { mode: 'ai' } });
    expect(ai.status()).toBe(503);
    expect(await ai.json()).toMatchObject({ success: false, code: 'ai-unavailable', message: 'AI writing is coming soon to Cue.' });
    const bad = await page.request.post(`${API}/api/recordings/${recId}/repurpose/poem/generate`, { data: { mode: 'starter' } });
    expect(bad.status()).toBe(400);

    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    const card = page.getByRole('region', { name: 'Show notes and posts' });
    await expect(card.getByTestId('repurpose-unavailable')).toHaveText(/AI writing is coming soon to Cue\. Cue can still build a starter/);
    await expect(card.getByRole('button', { name: /Write with AI/ })).toHaveCount(0);
    await expect(card.getByRole('alert')).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('repurpose-unavailable.png') });

    // Show notes starter, without AI: summary, chapters with timestamps, the link said out loud.
    await card.getByRole('button', { name: 'Build a starter' }).click();
    const notes = card.getByRole('textbox', { name: 'Show notes' });
    await expect(notes).toHaveValue(/^# Bread at home\n\n## Summary\n\n\S/);
    await expect(notes).toHaveValue(/## Chapters\n\n- 0:00 .+\n- 1:\d\d .+/);
    await expect(notes).toHaveValue(/## Links mentioned\n\n- \[breadclub\.com\/sourdough\]\(https:\/\/breadclub\.com\/sourdough\)/);
    await expect(card.getByTestId('draft-source')).toContainText('without AI');
    await page.screenshot({ path: test.info().outputPath('repurpose-starter.png') });

    // Downloads: Markdown as written, text without the markers.
    const [md] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: '.md' }).click()]);
    expect(md.suggestedFilename()).toBe('Bread at home - Show notes.md');
    const [txt] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: '.txt' }).click()]);
    expect(txt.suggestedFilename()).toBe('Bread at home - Show notes.txt');

    // An edit is saved on leaving the box and survives a reload.
    await notes.fill('# Bread at home\n\nMy own notes.');
    await notes.blur();
    await expect(card.getByRole('status')).toHaveText('Saved');
    await expect.poll(() => storedBody(recId, 'show-notes')).toBe('# Bread at home\n\nMy own notes.');
    await page.reload();
    await page.getByRole('tab', { name: 'Transcript' }).click();
    await expect(card.getByRole('textbox', { name: 'Show notes' })).toHaveValue('# Bread at home\n\nMy own notes.');
    await expect(card.getByTestId('draft-source')).toHaveText('Your version.');

    // Writing again asks first; Earlier versions brings the starter back.
    await card.getByRole('button', { name: 'New starter' }).click();
    await card.getByRole('button', { name: 'Keep mine' }).click();
    await card.getByRole('button', { name: /Earlier versions \(1\)/ }).click();
    await card.getByRole('button', { name: 'Restore' }).click();
    await expect(card.getByRole('textbox', { name: 'Show notes' })).toHaveValue(/## Chapters/);

    // The notes go into the episode description as simple HTML.
    await card.getByRole('button', { name: 'Put in episode description' }).click();
    await expect(card.getByTestId('episode-push').getByRole('status')).toContainText('Episode 1: Bread');
    const epNotes = mongo(`print(db.podcastepisodes.findOne({_id:ObjectId("${episodeId}")}).notes)`);
    expect(epNotes).toMatch(/^<p><strong>Summary<\/strong><\/p>/);
    expect(epNotes).toContain('<a href="https://breadclub.com/sourdough">breadclub.com/sourdough</a>');

    // X thread starter: numbered posts with counts.
    await card.getByRole('radio', { name: 'X thread' }).click();
    await card.getByRole('button', { name: 'Build a starter' }).click();
    await expect(card.getByRole('textbox', { name: 'X thread' })).toHaveValue(/ 1\/\d+\n\n---\n\n/);
    await expect(card.getByTestId('thread-counts')).toContainText('each within 280 characters');
  } finally {
    cleanup();
  }
});

test('show notes and posts: a take without a transcript says so and builds nothing', async ({ page }) => {
  await signIn(page);
  cleanup();
  const recId = mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const p=db.projects.insertOne({userId:u,name:"${NAME}",description:"",recordings:[],edits:[],exports:[],createdAt:new Date(),updatedAt:new Date()}).insertedId;
    print(db.recordings.insertOne({projectId:p,name:"No words yet",status:"ready",duration:30,tracks:[],createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  try {
    const res = await page.request.post(`${API}/api/recordings/${recId}/repurpose/show-notes/generate`, { data: { mode: 'starter' } });
    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'no-transcript' });
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    const card = page.getByRole('region', { name: 'Show notes and posts' });
    await expect(card).toContainText('Once the transcript is ready');
    await expect(card.getByRole('button', { name: 'Build a starter' })).toHaveCount(0);
  } finally {
    cleanup();
  }
});

/**
 * Make all and Download pack (tracker ux-bulk-quick-wins), with no AI key:
 * the blog post and newsletter are built as starters without AI (said on each
 * step), show notes already written are not touched, three quote cards are
 * made from the best lines, and the pack is one ZIP holding the drafts and the
 * cards. A second Make all writes nothing over what is there.
 */
test('make all builds the blog, newsletter and quote cards, then the pack downloads as one zip', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  cleanup();
  const { recId } = seed();
  const dropCards = () => mongo(`db.quotecards.deleteMany({recordingId:ObjectId("${recId}")})`);
  try {
    const got = (await (await page.request.get(`${API}/api/recordings/${recId}/repurpose`)).json()) as { available: boolean };
    test.skip(got.available, 'This server has an AI key; the starter path does not apply.');
    const empty = await page.request.get(`${API}/api/recordings/${recId}/repurpose/pack`);
    expect(empty.status()).toBe(409);
    expect(await empty.json()).toMatchObject({ code: 'empty' });

    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    const card = page.getByRole('region', { name: 'Show notes and posts' });
    await card.getByRole('button', { name: 'Build a starter' }).click();
    await expect(card.getByRole('textbox', { name: 'Show notes' })).toHaveValue(/## Summary/);

    await card.getByTestId('make-all-button').click();
    const step = (id: string) => card.locator(`[data-testid="make-all-step"][data-step="${id}"]`);
    await expect(step('quotes')).toHaveAttribute('data-state', /done|failed/, { timeout: 120_000 });
    await expect(step('blog')).toHaveAttribute('data-state', 'done');
    await expect(step('blog')).toContainText('A starter without AI.');
    await expect(step('newsletter')).toHaveAttribute('data-state', 'done');
    await expect(step('quotes')).toHaveAttribute('data-state', 'done');
    await expect(step('quotes')).toContainText('3 made.');
    await expect(card.getByTestId('make-all-summary')).toHaveText(/^All made\./);
    expect(storedBody(recId, 'blog')).toMatch(/\S/);
    expect(storedBody(recId, 'newsletter')).toMatch(/\S/);
    expect(mongo(`print(db.quotecards.countDocuments({recordingId:ObjectId("${recId}"),"png.s3Key":{$exists:true}}))`)).toBe('3');

    // Again: nothing written over, no new cards for the same lines.
    const blogBefore = storedBody(recId, 'blog');
    await card.getByTestId('make-all-button').click();
    await expect(step('quotes')).toHaveAttribute('data-state', /done|skipped/, { timeout: 60_000 });
    await expect(step('blog')).toHaveAttribute('data-state', 'skipped');
    expect(storedBody(recId, 'blog')).toBe(blogBefore);

    const [zip] = await Promise.all([page.waitForEvent('download'), card.getByTestId('download-pack').click()]);
    expect(zip.suggestedFilename()).toBe('Bread at home pack.zip');
    const listing = execFileSync('unzip', ['-l', await zip.path()], { encoding: 'utf8' });
    for (const f of ['show-notes.md', 'blog-post.md', 'newsletter.md']) expect(listing).toContain(f);
    expect(listing.match(/quote-cards\/.+\.png/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  } finally {
    dropCards();
    cleanup();
  }
});
