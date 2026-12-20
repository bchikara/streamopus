import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, autoTranscriptSettled, mongo, signIn, API_URL } from './support/helpers';

/**
 * Moment labels and scores (tracker viral-llm-scoring) with AI writing not
 * set up: every candidate gets a label from the transcript alone (laugh,
 * Q&A, insight), drawn as "from the transcript", the AI pass answers 503
 * 'ai-unavailable', the Moments list shows the shared not-set-up line, and
 * the list filters by label and sorts by time.
 *
 * The take is a 30 second file made here and added through the Library; its
 * transcript (two speakers) and three suggested clips are written straight
 * to the database. Skipped when the server has ANTHROPIC_API_KEY set.
 * Everything it makes is removed at the end.
 */

const SHOW = 'E2E moment scoring show';
const FILE = path.join(os.tmpdir(), 'e2e-moment-scoring.mp4');

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);

/** [speaker, text] turns from `at` seconds, 0.4 s a word. */
function turns(at: number, parts: Array<[string, string]>): string[] {
  const out: string[] = [];
  let t = at;
  for (const [who, text] of parts) {
    for (const w of text.split(' ')) { out.push(`{start:${t.toFixed(2)},end:${(t + 0.35).toFixed(2)},text:${JSON.stringify(w)},speaker:"${who}",confidence:0.95}`); t += 0.4; }
  }
  return out;
}

const LAUGH = turns(1, [['A', 'and then the camera fell right into the soup'], ['B', '[laughter] no way that happened']]);
const QA = turns(11, [['A', 'so how did you find your first customers?'], ['B', 'honestly we emailed every single person who ever visited the site and asked them']]);
const KEY = turns(21, [['A', 'the key is that 80% of revenue came from 3 customers']]);

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body, api }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  }, { method, url, body, api: API_URL });
}

async function cleanUp(page: Page) {
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) {
    const recs = mongo(`print(db.recordings.find({projectId:ObjectId("${id}")}).toArray().map(r=>'ObjectId("'+r._id+'")').join(","))`);
    await api(page, 'DELETE', `/api/projects/${id}`);
    if (recs) mongo(`db.clips.deleteMany({recordingId:{$in:[${recs}]}}); db.transcripts.deleteMany({recordingId:{$in:[${recs}]}})`);
  }
}

async function seed(page: Page): Promise<{ recId: string; ids: string[] }> {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=30', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', FILE]);
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption('__new__');
  await sheet.getByLabel('Name of the new show').fill(SHOW);
  await sheet.locator('input[type=file]').setInputFiles(FILE);
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });

  const recId = mongo(`print(db.recordings.findOne({projectId:ObjectId("${showId()}")})._id.toString())`);
  await expect.poll(() => mongo(`print(db.tracks.countDocuments({recordingId:ObjectId("${recId}"),type:"video",status:"ready"}))`), { timeout: 90_000 }).toBe('1');
  await autoTranscriptSettled(recId);
  const ids = mongo(`
    const r=ObjectId("${recId}"); const p=ObjectId("${showId()}"); const u=${user()};
    db.transcripts.deleteMany({recordingId:r}); db.clips.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:30,translations:[],generatedAt:new Date(),fullText:"",words:[${[...LAUGH, ...QA, ...KEY].join(',')}]});
    const mk=(s,e,title,score)=>db.clips.insertOne({recordingId:r,projectId:p,userId:u,startSec:s,endSec:e,transcript:title,title,score,
      signals:{paceRatio:1,hookCount:0,questionCount:0,meanConfidence:0.9,durationSec:e-s},status:"suggested",detectorVersion:"e2e-moment-scoring",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString();
    print([mk(1,8,"The camera fell into the soup",40),mk(11,20,"How we found our first customers",70),mk(21,26,"Where the revenue came from",55)].join(" "))`);
  return { recId, ids: ids.split(' ') };
}

test('without an AI key, moments are labelled from the transcript and can be filtered and sorted', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const { recId, ids: [laugh, qa, key] } = await seed(page);

    const got = await api(page, 'GET', `/api/clips/moments?recordingId=${recId}`);
    test.skip(got.ai?.state === 'ready', 'ANTHROPIC_API_KEY is set on this server');
    expect(got.ai).toEqual({ state: 'not-set-up', message: 'AI writing is coming soon to Cue.' });
    expect(got.moments[laugh]).toMatchObject({ label: 'laugh', source: 'transcript', score: 40, reason: 'Laughter in the transcript' });
    expect(got.moments[qa]).toMatchObject({ label: 'qa', source: 'transcript', score: 70 });
    expect(got.moments[key]).toMatchObject({ label: 'insight', source: 'transcript', reason: 'Says "the key is" with numbers' });

    // The AI pass is refused calmly and nothing is stored.
    const scored = await api(page, 'POST', '/api/clips/moments/score', { recordingId: recId });
    expect(scored.status).toBe(503);
    expect(scored.code).toBe('ai-unavailable');
    expect(mongo(`print(db.clips.countDocuments({recordingId:ObjectId("${recId}"),moment:{$exists:true}}))`)).toBe('0');

    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    await expect(page.getByTestId('moments-ai-off')).toHaveText(/AI moment scoring is coming soon to Cue\./);
    await expect(page.getByTestId('moments-score-ai')).toHaveCount(0);
    const labels = page.getByTestId('moment-label');
    await expect(labels).toHaveCount(3);
    for (const l of await labels.all()) await expect(l).toHaveAttribute('data-source', 'transcript');
    await expect(page.getByTestId('moment-reason').filter({ hasText: 'From the transcript: Laughter in the transcript.' })).toBeVisible();
    // Every moment shows its clip score (clip-score-learns); these hand-made rows keep their stored one.
    await expect(page.getByTestId('moment-score')).toHaveText(['70', '55', '40']);

    // Best score first: Q&A (70), insight (55), laugh (40).
    const titles = page.getByRole('listitem').locator('span.block');
    await expect(titles).toHaveText([/first customers/, /revenue/, /soup/]);
    await page.getByLabel('Sort').selectOption('time');
    await expect(titles).toHaveText([/soup/, /first customers/, /revenue/]);

    const filter = page.getByTestId('moment-filter');
    await filter.getByRole('button', { name: /Laugh/ }).click();
    await expect(titles).toHaveText([/soup/]);
    await filter.getByRole('button', { name: 'All' }).click();
    await expect(titles).toHaveCount(3);
  } finally {
    await cleanUp(page);
  }
});

/**
 * Keep top N and Drip the kept clips (tracker ux-bulk-quick-wins). The laugh
 * is skipped first; Keep top 3 then cuts only the two still waiting (a skipped
 * moment is never kept), and once both are cut "Drip 2 kept clips" opens Drip
 * clips with exactly those two ticked. Order by score is pinned by
 * lib/clips/__checks__/keep-many.check.mjs. Needs the render worker (the cut).
 */
test('keep top N skips what was skipped, then drips the kept clips pre-ticked', async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const { recId, ids: [laugh, qa, key] } = await seed(page);
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    const bulk = page.getByTestId('moment-bulk');
    await expect(bulk.getByTestId('keep-all')).toHaveText(/Keep all \(3\)/);
    await page.getByTestId('moment').filter({ hasText: /soup/ }).getByRole('button', { name: 'Skip' }).click();
    await expect(bulk.getByTestId('keep-all')).toHaveText(/Keep all \(2\)/);
    await bulk.getByTestId('keep-top-count').selectOption('3');
    await bulk.getByTestId('keep-top').click();
    await expect(bulk.getByTestId('kept-line')).toContainText('2 kept', { timeout: 15_000 });
    const status = (id: string) => mongo(`print(db.clips.findOne({_id:ObjectId("${id}")}).status)`);
    expect(status(laugh)).toBe('discarded');
    await expect.poll(() => [status(qa), status(key)].join(','), { timeout: 180_000 }).toBe('ready,ready');
    const drip = bulk.getByTestId('drip-kept');
    await expect(drip).toHaveText(/Drip 2 kept clips/, { timeout: 30_000 });
    await drip.click();
    const dialog = page.getByRole('dialog', { name: 'Drip clips' });
    await expect(dialog.getByTestId('drip-carried')).toHaveText('2 kept clips ticked. Pick the accounts.');
    await expect(dialog.locator('[data-testid="drip-clip"]:checked')).toHaveCount(2);
  } finally {
    await cleanUp(page);
  }
});
