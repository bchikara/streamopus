import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn, API_URL } from './support/helpers';
import { chapterTake, clipTakes } from '../backend/src/services/__checks__/fixtures/aiQualityTakes';

/**
 * The AI quality pass (trackers clip-score-learns, viral-detect-transcript,
 * ai-chapters, ai-metadata, ai-diarization), with AI writing not set up:
 * - clips: the detector runs on a two-person interview; the workspace has
 *   ten posted clips with results, so the Moments list shows spread-out
 *   calibrated scores, the why chips and "based on 10 of your past clips";
 * - chapters: Copy timestamps gives YouTube's format (0:00 first, 10 s or
 *   more apart), and the starter titles & description (no AI) carries them;
 * - speakers: renaming one in the Transcript tab updates the transcript, the
 *   stored text, and the same person in the session's other take.
 * Takes, transcripts and results are written straight to the database (no
 * media is needed); everything made is removed at the end.
 */

const SHOW = 'E2E AI quality show';
const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;

type Word = { start: number; end: number; text: string; speaker?: string; confidence?: number };
const json = (words: Word[]) => JSON.stringify(words.map((w) => ({ start: w.start, end: w.end, text: w.text, confidence: w.confidence ?? 0.95, ...(w.speaker ? { speaker: w.speaker } : {}) })));

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body, api }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  }, { method, url, body, api: API_URL });
}

function cleanUp(): void {
  mongo(`db.projects.find({name:"${SHOW}"}).forEach(p=>{db.recordings.find({projectId:p._id}).forEach(r=>{for (const c of ['transcripts','chaptersets','metadatadrafts','clips']) db[c].deleteMany({recordingId:r._id});});db.recordings.deleteMany({projectId:p._id});db.clipoutcomes.deleteMany({'signals.e2e':true});db.projects.deleteOne({_id:p._id})})`);
}

/** A show in the account's own workspace, and takes in it; returns [workspaceId, showId, ...takeIds]. */
function seed(takes: Array<{ name: string; words: Word[]; duration: number; sessionId?: string; speakerSource?: string }>): string[] {
  const rows = takes.map((t) => `{name:${JSON.stringify(t.name)},words:${json(t.words)},duration:${t.duration},sessionId:${t.sessionId ? `ObjectId("${t.sessionId}")` : 'null'},speakerSource:${JSON.stringify(t.speakerSource ?? null)}}`);
  return mongo(`
    const u=${user()};
    const ws=db.workspaces.findOne({personalOf:u})||db.workspaces.findOne({'members.userId':u});
    const p=db.projects.insertOne({userId:u,workspaceId:ws._id,name:"${SHOW}",description:"",recordings:[],edits:[],exports:[],createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const ids=[ws._id.toString(),p.toString()];
    for (const t of [${rows.join(',')}]) {
      const r=db.recordings.insertOne({projectId:p,sessionId:t.sessionId||undefined,name:t.name,status:"ready",duration:t.duration,tracks:[],transcriptStatus:"completed",createdAt:new Date(),updatedAt:new Date()}).insertedId;
      db.transcripts.insertOne({recordingId:r,language:"en",duration:t.duration,translations:[],speakers:[],generatedAt:new Date(),fullText:"",words:t.words,...(t.speakerSource?{speakerSource:t.speakerSource}:{})});
      ids.push(r.toString());
    }
    print(ids.join(" "))`).split(' ');
}

test.beforeEach(() => cleanUp());
test.afterEach(() => cleanUp());

test('clips show spread-out calibrated scores with why chips, learned from the workspace\'s results', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  const interview = clipTakes()[1];
  const [ws, , recId] = seed([{ name: 'Bakery interview', words: interview.words, duration: interview.duration }]);
  // Ten posted clips with a week of results: strong openings did well here.
  mongo(`
    const u=${user()};
    for (let i=0;i<10;i++){ const hook=[0,0.4,0.6,0.8,1][i%5]; const views=Math.round(300*Math.exp(2*hook+0.1*(i%3)));
      db.clipoutcomes.insertOne({_id:new ObjectId(),workspaceId:ObjectId("${ws}"),userId:u,clipId:new ObjectId(),platform:i%2?"youtube":"tiktok",predictedScore:50,
        signals:{e2e:true,hookOpen:hook,hookCount:1,questionCount:i%3,paceRatio:1,meanConfidence:0.9,durationSec:30,keywordCount:2},
        publishedAt:new Date(Date.now()-10*864e5),latest:{views},latestAt:new Date(),at7d:{views,likes:Math.round(views/20)},expiresAt:new Date(Date.now()+300*864e5),createdAt:new Date(),updatedAt:new Date()}); }`);

  await page.goto('/dashboard/library');
  const started = await api(page, 'POST', '/api/clips/detect', { recordingId: recId });
  expect(started.status).toBe(202);
  await expect.poll(() => Number(mongo(`print(db.clips.countDocuments({recordingId:ObjectId("${recId}")}))`)), { timeout: 60_000 }).toBeGreaterThan(1);
  expect(mongo(`print(db.clips.distinct("detectorVersion",{recordingId:ObjectId("${recId}")}).join())`)).toBe('heuristic-v2');

  const got = await api(page, 'GET', `/api/clips/moments?recordingId=${recId}`);
  const views = Object.values(got.moments as Record<string, { score: number; why: string[] }>);
  const scores = views.map((v) => v.score);
  expect(Math.max(...scores) - Math.min(...scores)).toBeGreaterThanOrEqual(15);
  expect(scores.filter((s) => s >= 80 && s <= 99).length).toBeLessThan(scores.length);
  expect(views.some((v) => v.why.length > 0)).toBe(true);
  expect(got.basis).toMatchObject({ clips: 10, learned: true });

  await page.goto(`/dashboard/library/rec-${recId}`);
  await page.getByRole('tab', { name: /Moments/ }).click();
  await expect(page.getByTestId('score-basis')).toHaveText(/based on 10 of your past clips/);
  await expect(page.getByTestId('score-basis')).toHaveAttribute('data-learned', 'yes');
  const pills = page.getByTestId('moment-score');
  await expect(pills).toHaveCount(scores.length);
  const shown = (await pills.allTextContents()).map(Number).sort((a, b) => b - a);
  expect(shown).toEqual([...scores].sort((a, b) => b - a));
  await expect(page.getByTestId('moment-reasons').first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('clip-scores.png'), fullPage: true });
});

test('chapters copy in YouTube\'s format, and the starter description (no AI) carries them', async ({ page, context }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const take = chapterTake(['sourdough', 'pricing', 'hiring', 'marketing', 'equipment'], 21);
  const [, , recId] = seed([{ name: 'Running a bakery', words: take.words, duration: take.duration }]);
  await page.goto(`/dashboard/library/rec-${recId}`);
  await page.getByRole('tab', { name: 'Transcript' }).click();
  const chapters = page.getByRole('region', { name: 'Chapters' });
  await expect(chapters.locator('ol > li')).toHaveCount(5, { timeout: 30_000 });
  await chapters.getByRole('button', { name: 'Copy timestamps' }).click();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  const lines = text.split('\n');
  expect(lines[0]).toMatch(/^0:00 \S/);
  const secs = lines.map((l) => { const [m, s] = l.split(' ')[0].split(':').map(Number); return m * 60 + s; });
  for (let i = 1; i < secs.length; i++) expect(secs[i] - secs[i - 1]).toBeGreaterThanOrEqual(10);

  const card = page.getByTestId('take-metadata');
  const meta = await api(page, 'GET', `/api/recordings/${recId}/metadata`);
  test.skip(meta.available === true, 'ANTHROPIC_API_KEY is set on this server');
  await card.getByTestId('metadata-starter').click();
  await expect(card.getByTestId('metadata-source')).toHaveAttribute('data-source', 'starter');
  await expect(card.getByRole('textbox', { name: 'YouTube description' })).toHaveValue(/Chapters\n0:00 /);
  await card.getByRole('radio', { name: 'X' }).click();
  await expect(card.getByRole('textbox', { name: 'X post' })).not.toHaveValue('');
  await card.getByRole('radio', { name: 'Instagram' }).click();
  await expect(card.getByRole('textbox', { name: 'Instagram caption' })).not.toHaveValue('');
  await page.screenshot({ path: test.info().outputPath('metadata-starter.png'), fullPage: true });
});

test('renaming a speaker updates the transcript, its text and the session\'s other take', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  const w = (s: number, text: string, speaker: string): Word => ({ start: s, end: s + 0.4, text, speaker });
  const words = [w(0.2, 'Welcome', 'Ana'), w(0.7, 'to', 'Ana'), w(1.1, 'the', 'Ana'), w(1.6, 'show.', 'Ana'), w(4.2, 'Thanks', 'Ben'), w(4.7, 'for', 'Ben'), w(5.1, 'having', 'Ben'), w(5.7, 'me.', 'Ben')];
  const session = mongo('print(new ObjectId().toString())');
  const [, , take1, take2] = seed([
    { name: 'Part one', words, duration: 12, sessionId: session, speakerSource: 'tracks' },
    { name: 'Part two', words, duration: 12, sessionId: session, speakerSource: 'tracks' },
  ]);
  await page.goto(`/dashboard/library/rec-${take1}`);
  await page.getByRole('tab', { name: 'Transcript' }).click();
  const ben = page.getByTestId('transcript-speaker').filter({ hasText: 'Ben' });
  await ben.click();
  await page.getByTestId('speaker-name').fill('Ben Ortiz');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('transcript-speaker').filter({ hasText: 'Ben Ortiz' })).toBeVisible();
  await expect.poll(() => mongo(`print(db.transcripts.findOne({recordingId:ObjectId("${take1}")}).fullText)`)).toContain('Ben Ortiz: Thanks for having me.');
  // The same person in the session's other take (both labelled from people's own tracks).
  expect(mongo(`print(db.transcripts.findOne({recordingId:ObjectId("${take2}")}).speakers.map(s=>s.id+"="+s.name).join())`)).toBe('Ben=Ben Ortiz');
  const words2 = (await api(page, 'GET', `/api/recordings/${take2}/transcript`)).transcript;
  expect(words2.speakers).toEqual([{ id: 'Ben', name: 'Ben Ortiz' }]);
  await page.screenshot({ path: test.info().outputPath('speaker-rename.png') });
});
