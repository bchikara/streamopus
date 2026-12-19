import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, SIGNED_OUT, hostEntersStudio, mongo, resetSession, signIn } from './support/helpers';
import { openMorePanel } from './support/studioPanels';

/**
 * Webinar view-only audience (tracker web-audience-mode): an attendee on the
 * watch page chats, asks a question and raises a hand; the host, in a
 * separate browser context in the studio, sees the chat in the Attendees
 * panel and hides a line, sees the question in Polls and Q&A, and invites
 * the attendee to the stage, who then joins as a named guest. The same chat
 * reaches the crew's Stream chat with the Watch page badge, and a hide there
 * hides the line on the watch page.
 *
 * Needs: the backend with EMAIL_MODE=outbox (the watch link is read from the
 * confirmation email) and AUDIENCE_RTMP_URL + AUDIENCE_HLS_URL set (the test
 * skips otherwise). The show is made "live" by an open StreamRun row, so no
 * egress runs and no video plays: the player shows its waiting slate, which
 * is fine here, everything else works without a picture. If the usage
 * settler closes that row (LiveKit does not know the egress id), the watch
 * page moves to "ended"; the test re-opens it before each attendee step.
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

const keepLive = (egressId: string) => mongo(`db.streamruns.updateOne({egressId:"${egressId}"},{$set:{lastSeenAt:new Date()},$unset:{endedAt:1}})`);

test('attendee chat, question and raised hand reach the host; invite to stage seats a named guest', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const stamp = Date.now();
  const email = `attendee-${stamp}@example.test`;
  const egressId = `e2e-audience-${stamp}`;
  // Unique per run: the session's Q&A outlives the test (resetSession leaves it).
  const question = `Will the slides be shared? ${stamp}`;
  resetSession();
  // Registration is closed ("This event has happened") when the shared test session's date is past
  // or its status is "ended": an earlier studio spec whose host left ends it after HOST_GRACE_SECONDS
  // (services/hostPresence.ts). Make it upcoming and not ended; both are put back afterwards.
  const old = JSON.parse(mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(JSON.stringify({date:s.date.toISOString(), status:s.status||null, endedAt:s.endedAt?s.endedAt.toISOString():null}))`)) as { date: string; status: string | null; endedAt: string | null };
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{date:new Date(${Date.now() + 2 * 86400000}),status:"scheduled"},$unset:{endedAt:1}})`);
  await signIn(page);
  const saved = await api(page, 'PUT', `/api/webinars/session/${E2E.sessionId}`, { open: true, capacity: null, audience: { enabled: true, chat: true, capacity: 50 } });
  expect(saved.status).toBe(200);
  const publicId = String((saved.json.webinar as { publicId: string }).publicId);

  const visitor = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT, permissions: ['camera', 'microphone'] });
  const v = await visitor.newPage();
  try {
    // Register as a member of the audience and read the personal watch link from the outbox.
    await v.goto(`/register/${publicId}`);
    await v.getByLabel('Your name').fill('Ada Attendee', { timeout: 60_000 });
    await v.getByLabel('Email', { exact: true }).fill(email);
    await v.getByLabel(/I agree to receive emails/).check();
    await v.getByRole('button', { name: 'Register' }).click();
    await expect(v.getByText('You are registered')).toBeVisible();
    await expect.poll(() => watchLinkFor(email), { timeout: 30_000 }).not.toBeNull();
    const watch = watchLinkFor(email) as string;
    const token = watch.split('/').pop() as string;

    // The show is live (an open stream run); skip when this server has no audience feed.
    const hostId = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).userId.toString())`);
    mongo(`db.streamruns.insertOne({egressId:"${egressId}",userId:ObjectId("${hostId}"),sessionId:"${E2E.sessionId}",startedAt:new Date(),lastSeenAt:new Date(),createdAt:new Date(),updatedAt:new Date()})`);
    const view = await v.evaluate(async ({ api, token }) => (await fetch(`${api}/api/webinars/watch/${token}`)).json() as Promise<{ watch?: { audience?: { on?: boolean } } }>, { api: API, token });
    test.skip(!view.watch?.audience?.on, 'AUDIENCE_RTMP_URL / AUDIENCE_HLS_URL are not set on this backend.');

    // Host in the studio, Attendees panel open.
    await hostEntersStudio(page);
    await openMorePanel(page, 'Attendees');

    // Attendee: the watch page shows the live layout with chat, Q&A, polls and Raise hand.
    keepLive(egressId);
    await v.goto(watch);
    await expect(v.getByRole('button', { name: 'Raise hand' })).toBeVisible({ timeout: 60_000 });

    // Chat reaches the host; the host hides it and it leaves the attendee's chat.
    await v.getByLabel('Message').fill('Hello from the audience');
    await v.getByRole('button', { name: 'Send' }).click();
    await expect(v.getByRole('list', { name: 'Chat' }).getByText('Hello from the audience')).toBeVisible();
    await expect(page.getByText('Hello from the audience')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Hide message from Ada Attendee' }).click();
    await expect(v.getByRole('list', { name: 'Chat' }).getByText('Hello from the audience')).toBeHidden({ timeout: 30_000 });

    // The same chat in the crew's Stream chat, with the Watch page badge; hiding it there hides it on the watch page.
    await page.getByRole('tablist', { name: 'Studio panels' }).getByRole('tab', { name: 'Chat', exact: true }).click();
    await page.getByRole('tab', { name: 'Stream chat' }).click();
    await expect(page.getByText('Hidden message from Ada Attendee')).toBeVisible({ timeout: 30_000 });
    await v.getByLabel('Message').fill('Watch page line for Stream chat');
    await v.getByRole('button', { name: 'Send' }).click();
    const line = page.getByRole('listitem').filter({ hasText: 'Watch page line for Stream chat' });
    await expect(line).toBeVisible({ timeout: 30_000 });
    await expect(line.getByText('Watch page', { exact: true })).toBeVisible();
    await line.hover();
    await line.getByRole('button', { name: 'Hide message' }).click();
    await expect(v.getByRole('list', { name: 'Chat' }).getByText('Watch page line for Stream chat')).toBeHidden({ timeout: 30_000 });

    // A question lands in the studio's Q&A queue.
    await v.getByRole('tab', { name: 'Q&A' }).click();
    await v.getByLabel('Your question').fill(question);
    await v.getByRole('button', { name: 'Ask', exact: true }).click();
    await openMorePanel(page, 'Polls and Q&A');
    await page.getByRole('tab', { name: /Q&A/ }).click();
    await expect(page.getByText(question)).toBeVisible({ timeout: 30_000 });

    // Raise hand, the host invites to the stage, the attendee joins under their name.
    keepLive(egressId);
    await v.getByRole('button', { name: 'Raise hand' }).click();
    await expect(v.getByRole('button', { name: 'Lower hand' })).toBeVisible();
    await openMorePanel(page, 'Attendees');
    await page.getByRole('tab', { name: /Hands/ }).click();
    await expect(page.getByText('Ada Attendee')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Invite to stage' }).click();
    await expect(v.getByRole('region', { name: 'Invited to the stage' })).toBeVisible({ timeout: 30_000 });
    await v.getByLabel('Your name on screen').fill('Ada on stage');
    await v.getByRole('button', { name: 'Join the stage' }).click();
    await v.waitForURL(new RegExp(`/studio/${E2E.sessionId}`), { timeout: 60_000 });
    const crew = mongo(`print(JSON.stringify(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).crew.map((c)=>[c.name,c.role])))`);
    expect(crew).toContain('["Ada on stage","guest"]');
  } finally {
    await visitor.close();
    mongo(`db.streamruns.deleteOne({egressId:"${egressId}"})`);
    mongo(`db.registrants.deleteMany({email:"${email}"})`);
    mongo(`db.audiencemessages.deleteMany({sessionId:ObjectId("${E2E.sessionId}")})`);
    const restore = { date: `new Date("${old.date}")`, ...(old.status ? { status: JSON.stringify(old.status) } : {}), ...(old.endedAt ? { endedAt: `new Date("${old.endedAt}")` } : {}) };
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{${Object.entries(restore).map(([k, v]) => `${k}:${v}`).join(',')}}})`);
    resetSession();
  }
});
