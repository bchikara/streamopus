import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, SIGNED_OUT, mongo, resetSession, signIn } from './support/helpers';

/**
 * Webinar waiting room, attendee analytics and the viewer watermark, with two
 * registrants in browsers of their own and the host on the webinar page
 * (trackers web-waiting-room, web-attendee-analytics, web-recording-policy).
 *
 * Before the show: the watch page is the starting-soon scene with the host's
 * music (Play music, volume) and the pre-show chat, which both registrants
 * share. Go live (an open stream run, as in webinar-audience.spec.ts): the same
 * page switches to the player in place, the music control is gone, the chat
 * keeps the pre-show line without a reload, and the viewer's own email is drawn
 * over the player. Watch time and a raised hand land in the host's attendee
 * analytics, with the score's formula and a CSV export.
 *
 * Needs EMAIL_MODE=outbox and AUDIENCE_RTMP_URL + AUDIENCE_HLS_URL on the
 * backend (skips otherwise); no media server is needed, the player only waits.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

function watchLinkFor(email: string): string | null {
  if (!fs.existsSync(OUTBOX)) return null;
  for (const f of fs.readdirSync(OUTBOX).filter((x) => x.endsWith('.json')).sort()) {
    const m = JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to: string; text?: string };
    const hit = m.to.toLowerCase() === email && m.text?.match(/https?:\/\/\S+\/watch\/[A-Za-z0-9_-]{43}/)?.[0];
    if (hit) return new URL(hit).pathname;
  }
  return null;
}

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

test('waiting room music and pre-show chat carry into the live show; analytics and watermark', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  const stamp = Date.now();
  const emails = [`ada-${stamp}@example.test`, `bo-${stamp}@example.test`];
  const egressId = `e2e-waiting-${stamp}`;
  resetSession();
  const old = mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(JSON.stringify({date:s.date,startTime:s.startTime,endTime:s.endTime,timezone:s.timezone,status:s.status}))`);
  // Starts in 10 minutes (UTC), so the 15 minute waiting room is already open.
  const start = Math.ceil((Date.now() + 10 * 60_000) / 60_000) * 60_000;
  const day = new Date(start); day.setUTCHours(0, 0, 0, 0);
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{date:new Date(${day.getTime()}),startTime:"${hhmm(start)}",endTime:"${hhmm(start + 50 * 60_000)}",timezone:"UTC",status:"scheduled"}})`);
  await signIn(host);
  const saved = await api(host, 'PUT', `/api/webinars/session/${E2E.sessionId}`, {
    open: true, capacity: null, audience: { enabled: true, chat: true, capacity: 50 },
    waitingRoom: { opensMin: 15, chat: true, music: { kind: 'bed', bed: 'lofi', volume: 30 } },
    recordingPolicy: { watermark: true },
  });
  expect(saved.status).toBe(200);
  const publicId = String((saved.json.webinar as { publicId: string }).publicId);

  const ctxs = await Promise.all(emails.map(() => browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT })));
  const [ada, bo] = await Promise.all(ctxs.map((c) => c.newPage()));
  let keepLive: NodeJS.Timeout | undefined;
  try {
    const names = ['Ada Attendee', 'Bo Viewer'];
    for (const [i, p] of [ada, bo].entries()) {
      await p.goto(`/register/${publicId}`);
      await p.getByLabel('Your name').fill(names[i], { timeout: 60_000 });
      await p.getByLabel('Email', { exact: true }).fill(emails[i]);
      await p.getByLabel(/I agree to receive emails/).check();
      await p.getByRole('button', { name: 'Register' }).click();
      await expect(p.getByText('You are registered')).toBeVisible();
      await expect.poll(() => watchLinkFor(emails[i]), { timeout: 30_000 }).not.toBeNull();
    }
    const links = emails.map((e) => watchLinkFor(e) as string);
    const token = links[0].split('/').pop() as string;
    const view = await ada.evaluate(async ({ api, token }) => (await fetch(`${api}/api/webinars/watch/${token}`)).json() as Promise<{ watch?: { audience?: { on?: boolean } } }>, { api: API, token });
    test.skip(!view.watch?.audience?.on, 'AUDIENCE_RTMP_URL / AUDIENCE_HLS_URL are not set on this backend.');

    // The waiting room: starting-soon scene with the music control and the chat.
    for (const [i, p] of [ada, bo].entries()) {
      await p.goto(links[i]);
      await expect(p.getByTestId('starting-soon')).toBeVisible({ timeout: 60_000 });
      await expect(p.getByTestId('starting-soon')).toContainText(/Starts in \d+ min/);
    }
    await expect(ada.getByTestId('watermark')).toHaveCount(0); // drawn over the show, not the waiting scene
    const music = ada.getByTestId('waiting-music');
    await music.getByRole('button', { name: 'Play music' }).click();
    await expect(music.getByRole('button', { name: 'Pause music' })).toHaveAttribute('aria-pressed', 'true');
    await expect(music.getByRole('slider', { name: 'Music volume' })).toHaveValue('30');
    await music.getByRole('slider', { name: 'Music volume' }).fill('60');
    await expect(music.getByText('The music did not load.')).toHaveCount(0);

    await ada.getByLabel('Message').fill(`Hi before the show ${stamp}`);
    await ada.getByRole('button', { name: 'Send' }).click();
    await expect(bo.getByRole('list', { name: 'Chat' }).getByText(`Hi before the show ${stamp}`)).toBeVisible({ timeout: 30_000 });

    // Go live: the page switches in place (no reload), music gone, chat kept, watermark on.
    await ada.evaluate(() => { (window as unknown as { __sameDoc: number }).__sameDoc = 1; });
    const hostId = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).userId.toString())`);
    mongo(`db.streamruns.insertOne({egressId:"${egressId}",userId:ObjectId("${hostId}"),sessionId:"${E2E.sessionId}",startedAt:new Date(),lastSeenAt:new Date(),createdAt:new Date(),updatedAt:new Date()})`);
    // The usage settler closes a run LiveKit does not know (no egress here): keep it open while the test watches.
    keepLive = setInterval(() => mongo(`db.streamruns.updateOne({egressId:"${egressId}"},{$set:{lastSeenAt:new Date()},$unset:{endedAt:1}})`), 3000);
    await expect(ada.getByRole('button', { name: 'Raise hand' })).toBeVisible({ timeout: 60_000 });
    await expect(ada.getByTestId('starting-soon')).toHaveCount(0);
    await expect(ada.getByTestId('waiting-music')).toHaveCount(0);
    expect(await ada.evaluate(() => (window as unknown as { __sameDoc?: number }).__sameDoc)).toBe(1);
    await expect(ada.getByRole('list', { name: 'Chat' }).getByText(`Hi before the show ${stamp}`)).toBeVisible();
    await expect(ada.getByTestId('watermark').first()).toContainText(emails[0]);

    await ada.getByRole('button', { name: 'Raise hand' }).click();
    await expect(ada.getByRole('button', { name: 'Lower hand' })).toBeVisible();
    // Watch time: two heartbeats at least 20 s apart are credited.
    await expect.poll(() => Number(mongo(`const r=db.registrants.findOne({email:"${emails[0]}"}); print(r && r.watch ? r.watch.liveSec : 0)`)), { timeout: 120_000, intervals: [5000] }).toBeGreaterThan(0);

    // The host's attendee analytics.
    await host.goto(`/dashboard/schedule/${E2E.sessionId}/registration`);
    const stats = host.getByTestId('analytics-stats');
    await expect(stats).toContainText('Registered2', { timeout: 60_000 });
    await expect(stats).toContainText(/Attended live[12]/);
    const row = host.getByTestId('analytics-table').getByRole('row', { name: /Ada Attendee/ });
    await expect(row).toBeVisible();
    const cells = await row.getByRole('cell').allInnerTexts();
    // Name, Joined - left, Live, Replay, Chat, Questions, Upvotes, Votes, Hands, Score
    expect(cells[4]).toBe('1');
    expect(cells[8]).toBe('1');
    expect(Number(cells[9])).toBeGreaterThan(0);
    await expect(host.getByTestId('score-explained')).toContainText('Up to 60 points for watching');
    const download = host.waitForEvent('download');
    await host.getByRole('button', { name: 'Attendees CSV' }).click();
    const file = await (await download).path();
    const csv = fs.readFileSync(file, 'utf8');
    expect(csv).toContain('"Engagement score"');
    expect(csv).toContain(emails[0]);
  } finally {
    clearInterval(keepLive);
    for (const c of ctxs) await c.close();
    mongo(`db.streamruns.deleteOne({egressId:"${egressId}"})`);
    mongo(`db.registrants.deleteMany({email:{$in:${JSON.stringify(emails)}}})`);
    mongo(`db.audiencemessages.deleteMany({sessionId:ObjectId("${E2E.sessionId}")})`);
    mongo(`const o=${old}; db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{date:new Date(o.date),startTime:o.startTime,endTime:o.endTime,timezone:o.timezone,status:o.status}})`);
    mongo(`db.webinars.updateOne({sessionId:ObjectId("${E2E.sessionId}")},{$set:{recordingPolicy:{hostOnly:false,guestLocal:true,watermark:false}}})`);
    resetSession();
  }
});
