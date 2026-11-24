import { test, expect } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Titles & description in the Library (components/tape/library/TakeMetadata.tsx)
 * on a server with no ANTHROPIC_API_KEY: the card says AI writing is not set
 * up, in one calm line with no error styling and no Write button; the API
 * answers GET with available:false and POST generate with 503 and the plain
 * message; the rest of the transcript page still works. The take and its
 * transcript are written straight to the database and removed after.
 * With a key set this spec is skipped (the server reports available:true).
 */

/** The dev API (same origin the other specs call directly). */
const API = process.env.E2E_API_URL ?? 'https://localhost:8000';

function seedTake(): { showId: string; recId: string } {
  const ids = mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const words=[]; let t=0;
    for (const w of "We talked about shipping a podcast every week without burning out and the tools that make it easy".split(" ")) { words.push({start:t,end:t+0.36,text:w}); t+=0.4; }
    const p=db.projects.insertOne({userId:u,name:"E2E metadata show",description:"",recordings:[],edits:[],exports:[],createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const r=db.recordings.insertOne({projectId:p,name:"Weekly shipping",status:"ready",duration:Math.ceil(t),tracks:[],transcriptStatus:"completed",createdAt:new Date(),updatedAt:new Date()}).insertedId;
    db.transcripts.insertOne({recordingId:r,language:"en",duration:Math.ceil(t),translations:[],generatedAt:new Date(),fullText:words.map(w=>w.text).join(" "),words:words});
    print(p.toString()+" "+r.toString())`);
  const [showId, recId] = ids.split(' ');
  return { showId, recId };
}

const cleanup = (): void => {
  mongo(`db.projects.find({name:"E2E metadata show"}).forEach(p=>{db.recordings.find({projectId:p._id}).forEach(r=>{db.transcripts.deleteMany({recordingId:r._id});db.chaptersets.deleteMany({recordingId:r._id});db.metadatadrafts.deleteMany({recordingId:r._id})});db.recordings.deleteMany({projectId:p._id});db.projects.deleteOne({_id:p._id})})`);
};

test('titles & description: calm unavailable state without an AI key', async ({ page }) => {
  await signIn(page);
  cleanup();
  const { recId } = seedTake();
  try {
    const got = await page.request.get(`${API}/api/recordings/${recId}/metadata`);
    const body = (await got.json()) as { success: boolean; available: boolean; metadata: unknown };
    test.skip(body.available, 'This server has an AI key; the unavailable state does not apply.');
    expect(body).toMatchObject({ success: true, available: false, metadata: null });

    const gen = await page.request.post(`${API}/api/recordings/${recId}/metadata/generate`, { data: {} });
    expect(gen.status()).toBe(503);
    expect(await gen.json()).toMatchObject({ success: false, code: 'ai-unavailable', message: 'AI writing is not set up on this server' });

    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    const card = page.getByRole('region', { name: 'Titles and description' });
    await expect(card).toBeVisible();
    await expect(card.getByTestId('metadata-unavailable')).toHaveText(/AI writing is not set up on this server/);
    await expect(card.getByRole('button', { name: /Write titles/ })).toHaveCount(0);
    await expect(card.getByRole('alert')).toHaveCount(0);
    // The transcript beside it is untouched.
    await expect(page.getByText('shipping', { exact: false }).first()).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('metadata-unavailable.png') });
  } finally {
    cleanup();
  }
});
