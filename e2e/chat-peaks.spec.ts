import { execFileSync } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, autoTranscriptSettled, mongo, signIn, API_URL } from './support/helpers';

/**
 * Chat peaks (tracker viral-chat-peaks; backend services/chatPeaks.ts, frontend
 * components/tape/edit/marks/ChatPeaks.tsx and the clip review's "Why?"): a take
 * whose saved stream chat bursts at 10-14 s. The clip holding the burst carries
 * "chat spiked here" in moment scoring (API and the Moments review), the quiet
 * clip does not, and the editor's timeline shows one chat peak that jumps the
 * playhead there.
 *
 * The take is a two minute file added through the Library, in a session of its
 * own (the baseline is the session's, so other specs' takes never move it); its transcript is
 * heard by a stub speech service on E2E_SPEECH_STUB_PORT (the API must point at
 * it), then the transcript, clips, take ids and chat are written straight to
 * the database. Everything it makes is removed at the end.
 */

const SHOW = 'E2E chat peaks show';
const FILE = path.join(os.tmpdir(), 'e2e-chat-peaks.mp4');
const TAKE = `e2e-chat-peaks-take`;
const SESSION = 'E2E chat peaks session';
const STUB_PORT = Number(process.env.E2E_SPEECH_STUB_PORT || 0);
let stub: http.Server | null = null;

test.beforeAll(async () => {
  if (!STUB_PORT) return;
  stub = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: true, transcript: { language: 'en', duration: 30, words: [{ start: 1, end: 1.4, text: 'hello' }] } }));
    });
  });
  await new Promise<void>((resolve) => stub?.listen(STUB_PORT, '127.0.0.1', resolve));
});
test.afterAll(async () => { await new Promise<void>((resolve) => (stub ? stub.close(() => resolve()) : resolve())); });

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body, api }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  }, { method, url, body, api: API_URL });
}

async function cleanUp(page: Page) {
  mongo(`db.streamchatmessages.deleteMany({takeId:"${TAKE}"}); db.sessions.deleteMany({name:"${SESSION}"})`);
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) {
    const recs = mongo(`print(db.recordings.find({projectId:ObjectId("${id}")}).toArray().map(r=>'ObjectId("'+r._id+'")').join(","))`);
    if (recs) mongo(`db.edits.deleteMany({recordingId:{$in:[${recs}]}})`);
    await api(page, 'DELETE', `/api/projects/${id}`);
    if (recs) mongo(`db.clips.deleteMany({recordingId:{$in:[${recs}]}}); db.transcripts.deleteMany({recordingId:{$in:[${recs}]}})`);
  }
}

async function seed(page: Page): Promise<{ recId: string; hot: string; quiet: string }> {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=120', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=120',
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
    const r=ObjectId("${recId}"); const p=ObjectId("${showId()}"); const u=${user()}; const s=db.sessions.insertOne({name:"${SESSION}",userId:u,projectId:p,date:new Date(),startTime:"10:00",endTime:"11:00",status:"ended",createdAt:new Date(),updatedAt:new Date()}).insertedId;
    db.recordings.updateOne({_id:r},{$set:{sessionId:s,tempRecordingId:"${TAKE}",duration:120}});
    const words=[]; for(let i=0;i<60;i++) words.push({start:i*0.5,end:i*0.5+0.4,text:"word"+i,speaker:"A",confidence:0.95});
    db.transcripts.deleteMany({recordingId:r}); db.clips.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:120,translations:[],generatedAt:new Date(),fullText:"",words});
    const chat=[]; let n=0;
    const add=(ms)=>chat.push({sessionId:s,userId:u,takeId:"${TAKE}",takeMs:ms,mid:"e2e-cp-"+(n++),platform:"twitch",author:"Viewer",text:"wow",badges:[],at:new Date(),hidden:false,createdAt:new Date()});
    // Quiet chat all take (one message every 20 s), then twelve in three and a half seconds at 0:10.
    for(let ms=0;ms<120000;ms+=20000) add(ms);
    for(let k=0;k<12;k++) add(10000+k*300);
    db.streamchatmessages.insertMany(chat);
    const sig={paceRatio:1,hookCount:0,questionCount:0,meanConfidence:0.9,durationSec:8,hookOpen:0,keywordCount:1};
    const mk=(st,e,title)=>db.clips.insertOne({recordingId:r,projectId:p,userId:u,startSec:st,endSec:e,transcript:title,title,score:50,signals:sig,status:"suggested",detectorVersion:"heuristic-v2",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString();
    print([mk(4,12,"The moment chat lost it"),mk(18,26,"A quiet stretch")].join(" "))`);
  const [hot, quiet] = ids.split(' ');
  return { recId, hot, quiet };
}

test('chat peaks: a signal in moment scoring, a line in clip review, a mark on the editor timeline', async ({ page }) => {
  test.skip(!STUB_PORT, 'needs E2E_SPEECH_STUB_PORT and an API pointed at it');
  test.setTimeout(300_000);
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const { recId, hot, quiet } = await seed(page);

    const got = await api(page, 'GET', `/api/clips/moments?recordingId=${recId}`);
    expect(got.moments[hot].why).toContain('chat spiked here');
    expect(got.moments[hot].chat).toMatchObject({ atSec: 10 });
    expect(got.moments[hot].score).toBeGreaterThan(got.moments[quiet].score);
    expect(got.moments[quiet].chat).toBeUndefined();

    // Clip review: the hot clip is picked for the chat, and says how much it spiked.
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    await expect(page.getByTestId('moment-reasons').filter({ hasText: 'chat spiked here' })).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByTestId('moment-chat')).toHaveCount(1);
    await expect(page.getByTestId('moment-chat')).toHaveText(/^Chat spiked here: [\d.]+x its usual rate at 0:10 \(\d+ messages in 10 seconds\)\.$/);
    await page.screenshot({ path: test.info().outputPath('clip-review.png') });

    // Editor: one chat peak on the timeline; clicking it moves the playhead there.
    const made = await api(page, 'POST', '/api/edits', { recordingId: recId, name: 'E2E chat peaks edit' });
    await page.goto(`/dashboard/edit/${(made.edit as { id: string }).id}`);
    const peak = page.getByTestId('edit-chat-peak');
    await expect(peak).toHaveCount(1, { timeout: 60_000 });
    await expect(peak).toHaveAttribute('aria-label', /^Chat spiked: [\d.]+x the usual rate, \d+ messages in 10 seconds, at /);
    await peak.click();
    await expect.poll(async () => Number(await page.getByTestId('edit-playhead').getAttribute('aria-valuenow')), { timeout: 10_000 }).toBeGreaterThanOrEqual(9.9);
    await page.screenshot({ path: test.info().outputPath('editor.png') });
  } finally {
    await cleanUp(page);
  }
});
