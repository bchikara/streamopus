import { spawn, type ChildProcess } from 'node:child_process';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test, expect } from './support/test';
import { API_URL, LIVEKIT_HTTP, guestLeavesGreenRoom, mongo, signIn, SIGNED_OUT } from './support/helpers';

/**
 * Large meetings, phase 1 (docs/LARGE_MEETINGS.md, components/studio/meeting/large,
 * backend services/meetingLobby.ts):
 *
 * 1. Eight people in meeting mode: the host, two guests by the link and five simulated
 *    publishers (`lk perf load-test` into the meeting's LiveKit room). Guests join with
 *    the mic and camera they left on. On a small screen the gallery pages (4 a page) and paging
 *    changes which cameras this browser receives; audio is received from at most five.
 *    Mute all mutes a guest who unmuted. A raised hand shows in People in order and on
 *    the tile, and the host lowers it.
 * 2. Waiting room: a guest knocks and waits (no seat, no LiveKit token), the host admits
 *    from the banner, a second guest is denied and told so, and a locked meeting refuses
 *    someone new.
 * 3. Device choice: a guest who leaves the mic and camera on joins with both on, one who
 *    turns both off joins with both off, and a refresh (which skips the green room) comes
 *    back with the last choice made in the meeting.
 *
 * Needs the `lk` CLI (LK_BIN, default `lk`) for the simulated publishers, so CI does not
 * run test 1 yet (e2e/support/ci-specs.ts).
 */

const LK = process.env.LK_BIN ?? 'lk';
const KEY = process.env.LIVEKIT_API_KEY ?? 'devkey';
const SECRET = process.env.LIVEKIT_API_SECRET ?? 'secret';

let others: Browser | null = null;
let bots: ChildProcess | null = null;
let made: string | null = null;

test.afterEach(async () => {
  bots?.kill('SIGINT');
  bots = null;
  await others?.close();
  others = null;
  if (made) mongo(`db.meetings.deleteMany({sessionId:ObjectId("${made}")}); db.sessions.deleteOne({_id:ObjectId("${made}")})`);
  made = null;
});

function latestMeeting(): { id: string; token: string } {
  return JSON.parse(mongo('const s=db.sessions.find({kind:"meeting"}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify({id:String(s._id),token:s.shareToken}))')) as { id: string; token: string };
}

async function hostStartsMeeting(host: Page): Promise<{ id: string; token: string }> {
  await host.addInitScript(() => { try { localStorage.setItem('cue:e2e-hooks', '1'); } catch { /* the hook is optional */ } });
  await signIn(host);
  await host.goto('/dashboard');
  // Meetings start as just a call (mtg-plain-call); this one needs the transcript.
  await host.getByRole('radio', { name: 'With notes' }).click();
  await host.getByRole('button', { name: /Start a meeting/ }).click();
  await host.waitForURL(/\/studio\//, { timeout: 60_000 });
  const m = latestMeeting();
  made = m.id;
  await host.getByRole('button', { name: /Enter studio|Join now/i }).first().click({ timeout: 120_000 });
  await expect(host.getByTestId('meeting-gallery')).toBeVisible({ timeout: 120_000 });
  const gotIt = host.getByRole('button', { name: 'Got it' });
  if (await gotIt.isVisible().catch(() => false)) await gotIt.click();
  return m;
}

async function guest(browser: Browser, token: string, name: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, storageState: SIGNED_OUT, baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await page.goto(`/join/${token}`);
  await page.getByLabel('Your name').fill(name, { timeout: 120_000 });
  await page.getByRole('button', { name: /Join now/i }).click();
  return { ctx, page };
}

async function into(page: Page): Promise<void> {
  await guestLeavesGreenRoom(page);
  const gotIt = page.getByRole('button', { name: 'Got it' });
  if (await gotIt.isVisible({ timeout: 5_000 }).catch(() => false)) await gotIt.click();
}

/** Who this browser receives video and audio from, read from the LiveKit room (test hook). */
async function receiving(page: Page): Promise<{ video: string[]; audio: string[] }> {
  return page.evaluate(() => {
    const room = (window as unknown as { __cueMeetingRoom?: () => { remoteParticipants: Map<string, { identity: string; trackPublications: Map<string, { kind: string; isSubscribed: boolean; source: string }> }> } | null }).__cueMeetingRoom?.();
    const video: string[] = [];
    const audio: string[] = [];
    room?.remoteParticipants.forEach((p) => p.trackPublications.forEach((t) => {
      if (!t.isSubscribed) return;
      if (t.kind === 'video' && t.source === 'camera') video.push(p.identity);
      if (t.kind === 'audio') audio.push(p.identity);
    }));
    return { video: [...new Set(video)].sort(), audio: [...new Set(audio)].sort() };
  });
}

function startBots(room: string, count: number): ChildProcess {
  return spawn(LK, ['perf', 'load-test', '--url', LIVEKIT_HTTP, '--api-key', KEY, '--api-secret', SECRET, '--room', room,
    '--video-publishers', String(count), '--audio-publishers', String(count), '--identity-prefix', 'bot', '--video-resolution', 'low',
    '--num-per-second', '5', '--simulate-speakers', '--duration', '6m'], { stdio: 'ignore' });
}

test('large meeting: 8 people, paged gallery changes subscriptions, top voices only, mute all, raise hand @needs-lk-cli', async ({ page: host }) => {
  test.setTimeout(480_000);
  const m = await hostStartsMeeting(host);
  bots = startBots(m.id, 5);
  others = await chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--disable-audio-output'] });
  const a = await guest(others, m.token, 'Guest Alpha');
  await into(a.page);
  const b = await guest(others, m.token, 'Guest Beta');
  await into(b.page);

  // Everyone is here; the guests left their mic and camera on in the green room, so they joined with them on.
  await expect(host.getByTestId('meeting-count')).toHaveText('8 in the meeting', { timeout: 120_000 });
  await expect(a.page.getByTitle(/^Mute your mic/)).toBeVisible({ timeout: 30_000 });

  // A small screen: 4 a page, 2 pages. Paging changes what is received. The transcript panel
  // (open by default) covers a phone-width room, so it is closed first.
  await host.getByRole('tab', { name: 'Transcript' }).click();
  await host.setViewportSize({ width: 600, height: 420 });
  const gallery = host.getByTestId('meeting-gallery');
  await expect(gallery).toHaveAttribute('data-pages', '2', { timeout: 30_000 });
  await expect.poll(async () => (await receiving(host)).video.length, { timeout: 60_000 }).toBeGreaterThan(0);
  const first = await receiving(host);
  expect(first.video.length).toBeLessThanOrEqual(3);
  await host.getByRole('button', { name: 'Next page' }).click();
  await expect(host.getByTestId('gallery-page')).toHaveText('2 / 2');
  await expect.poll(async () => { const now = (await receiving(host)).video; return now.length > 0 && now.every((id) => !first.video.includes(id)); }, { timeout: 60_000 }).toBe(true);
  const second = await receiving(host);
  expect(second.video.length).toBeLessThanOrEqual(4);
  expect(second.audio.length).toBeLessThanOrEqual(5);
  test.info().annotations.push({ type: 'subscriptions', description: JSON.stringify({ page1: first, page2: second }) });
  await host.setViewportSize({ width: 1440, height: 900 });

  // Mute all: a guest whose mic is on is muted.
  await host.getByRole('tab', { name: 'People' }).click();
  const people = host.getByTestId('meeting-people');
  await expect(host.getByTestId('people-counts')).toContainText('8 in the meeting');
  await host.getByRole('button', { name: 'Mute all' }).click();
  await expect(a.page.getByTitle(/Unmute your mic/)).toBeVisible({ timeout: 30_000 });

  // Raise hand: in People in order, numbered on the tile, lowered by the host.
  await b.page.getByRole('button', { name: 'Raise hand' }).click();
  const hands = host.getByTestId('meeting-hands');
  await expect(hands).toContainText('Raised hands (1)', { timeout: 30_000 });
  await expect(hands).toContainText('Guest Beta');
  await a.page.getByRole('button', { name: 'Raise hand' }).click();
  await expect(hands).toContainText('Raised hands (2)', { timeout: 30_000 });
  await expect(hands.locator('li').first()).toContainText('Guest Beta');
  await hands.locator('li').first().getByRole('button', { name: 'Lower' }).click();
  await expect(hands).toContainText('Raised hands (1)', { timeout: 30_000 });
  await expect(hands).toContainText('Guest Alpha');
  await expect(people.getByPlaceholder('Search people')).toBeVisible();
  await people.getByPlaceholder('Search people').fill('Beta');
  await expect(people.getByTestId('people-row')).toHaveCount(1);
  await host.screenshot({ path: test.info().outputPath('large-meeting-people.png') });
  await a.ctx.close();
  await b.ctx.close();
});

test('large meeting: waiting room knock, admit, deny, lock', async ({ page: host }) => {
  test.setTimeout(360_000);
  const m = await hostStartsMeeting(host);
  await host.getByRole('tab', { name: 'People' }).click();
  await host.getByRole('switch', { name: 'Waiting room' }).click();
  await expect(host.getByRole('switch', { name: 'Waiting room' })).toHaveAttribute('aria-checked', 'true');

  others = await chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--disable-audio-output'] });
  const a = await guest(others, m.token, 'Knocking Kim');
  await expect(a.page.getByTestId('waiting-room')).toContainText('Waiting for the host to let you in', { timeout: 60_000 });
  // No seat while waiting: the studio and the LiveKit token both refuse.
  const refused = await a.page.evaluate(async ({ api, room }) => {
    const bearer = localStorage.getItem('token');
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) };
    const knock = await fetch(`${api}/api/sessions/${room}/meeting-room/knock`, { credentials: 'include', headers });
    const lk = await fetch(`${api}/api/livekit/token`, { method: 'POST', credentials: 'include', headers, body: JSON.stringify({ roomName: room, name: 'Knocking Kim' }) });
    const studio = await fetch(`${api}/api/sessions/${room}`, { credentials: 'include', headers });
    return { knock: (await knock.json()).status as string, token: lk.status, studio: studio.status };
  }, { api: API_URL, room: m.id });
  // Signed in (the knock answers for them), yet no seat: token and studio refused.
  expect(refused.knock).toBe('waiting');
  expect(refused.token).toBe(403);
  expect([403, 404]).toContain(refused.studio);
  expect(mongo(`print(db.sessions.findOne({_id:ObjectId("${m.id}")}).crew.filter(c=>c.name==="Knocking Kim").length)`)).toBe('0');

  // The host admits from the banner; the guest goes on into the green room and the meeting.
  await expect(host.getByTestId('lobby-banner')).toContainText('Knocking Kim is waiting to join', { timeout: 30_000 });
  await host.getByTestId('lobby-banner').getByRole('button', { name: 'Admit' }).click();
  await into(a.page);
  await expect(host.getByTestId('meeting-count')).toHaveText('2 in the meeting', { timeout: 60_000 });

  // A second knock is denied.
  const b = await guest(others, m.token, 'Denied Dan');
  await expect(b.page.getByTestId('waiting-room')).toBeVisible({ timeout: 60_000 });
  await host.getByRole('button', { name: 'Deny Denied Dan' }).click();
  await expect(b.page.getByTestId('waiting-denied')).toContainText('The host did not let you in', { timeout: 30_000 });
  expect(mongo(`print(db.sessions.findOne({_id:ObjectId("${m.id}")}).crew.filter(c=>c.name==="Denied Dan").length)`)).toBe('0');

  // Locked: someone new is refused at the link.
  await host.getByRole('switch', { name: 'Lock meeting' }).click();
  await expect(host.getByTestId('meeting-locked')).toBeVisible();
  const c = await guest(others, m.token, 'Late Lee');
  await expect(c.page.locator('#join-error')).toContainText('locked this meeting', { timeout: 30_000 });
  await host.screenshot({ path: test.info().outputPath('large-meeting-lobby.png') });
  await a.ctx.close();
  await b.ctx.close();
  await c.ctx.close();
});

/** The green room: allow devices if asked, set the mic and camera switches, then join. */
async function joinAsChosen(page: Page, choice: { mic: boolean; camera: boolean }): Promise<void> {
  await expect(page.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });
  const allow = page.getByRole('button', { name: /Allow camera and mic/i });
  const join = page.getByRole('button', { name: /^Join now/i });
  await expect(allow.or(join).first()).toBeVisible({ timeout: 120_000 });
  // The green room can swap Allow for Join by itself (permission already granted): never wait on a button that left.
  if (await allow.isVisible().catch(() => false)) await allow.click({ timeout: 5_000 }).catch(() => undefined);
  await expect(join.first()).toBeVisible({ timeout: 60_000 });
  // The preview's switches (components/studio/VideoPreview.tsx) start on in a small meeting.
  await expect(page.getByTitle('Mute your mic')).toBeVisible({ timeout: 30_000 });
  if (!choice.mic) await page.getByTitle('Mute your mic').click();
  if (!choice.camera) await page.getByTitle('Turn off your camera').click();
  await expect(page.getByTitle(choice.mic ? 'Mute your mic' : 'Unmute your mic')).toBeVisible();
  await join.first().click();
  await expect(page.getByTestId('meeting-gallery')).toBeVisible({ timeout: 120_000 });
  // The transcript notice comes up a moment after the room and covers the layout switch: wait for it, then close it.
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 15_000 }).catch(() => undefined);
}

const myTile = (page: Page) => page.locator('[data-testid="meeting-tile"]').filter({ hasText: '(you)' });

test('large meeting: each guest joins with the mic and camera they chose, spotlight without a stage, and the last choice kept on a refresh', async ({ page: host }) => {
  test.setTimeout(360_000);
  const m = await hostStartsMeeting(host);
  others = await chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--disable-audio-output'] });

  // Chose on: joins with both on.
  const on = await guest(others, m.token, 'On Olivia');
  await joinAsChosen(on.page, { mic: true, camera: true });
  await expect(on.page.getByTitle(/^Mute your mic/)).toBeVisible({ timeout: 30_000 });
  await expect(myTile(on.page)).toHaveAttribute('data-video', 'on', { timeout: 30_000 });

  // Chose off: joins with both off.
  const off = await guest(others, m.token, 'Off Oscar');
  await joinAsChosen(off.page, { mic: false, camera: false });
  await expect(off.page.getByTitle(/^Unmute your mic/)).toBeVisible({ timeout: 30_000 });
  await expect(myTile(off.page)).toHaveAttribute('data-video', 'off');
  await expect(host.getByTestId('meeting-count')).toHaveText('3 in the meeting', { timeout: 60_000 });

  // Spotlight in a meeting (no stage): the host spotlights Olivia; her star is pressed for the host, and
  // Oscar's speaker view features her.
  await host.getByRole('tab', { name: 'People' }).click();
  await host.getByRole('button', { name: 'Spotlight On Olivia' }).click();
  await expect(host.getByRole('button', { name: 'Stop spotlighting On Olivia' })).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
  await off.page.getByRole('button', { name: 'Speaker', exact: true }).click();
  await expect(off.page.locator('[data-testid="meeting-tile"][data-size="stage"]')).toContainText('On Olivia', { timeout: 30_000 });
  await off.page.getByRole('button', { name: 'Gallery', exact: true }).click();
  await host.getByRole('button', { name: 'Stop spotlighting On Olivia' }).click();
  await expect(host.getByRole('button', { name: 'Spotlight On Olivia' })).toHaveAttribute('aria-pressed', 'false', { timeout: 30_000 });

  // A refresh skips the green room: it comes back with the last choice made in the meeting (mic now on, camera still off).
  await off.page.getByTitle(/^Unmute your mic/).click();
  await expect(off.page.getByTitle(/^Mute your mic/)).toBeVisible({ timeout: 30_000 });
  await off.page.reload();
  await expect(off.page.getByTestId('meeting-gallery')).toBeVisible({ timeout: 120_000 });
  await expect(off.page.getByText('Ready when you are')).toHaveCount(0);
  await expect(off.page.getByTitle(/^Mute your mic/)).toBeVisible({ timeout: 60_000 });
  await expect(myTile(off.page)).toHaveAttribute('data-video', 'off');

  // The keyboard shortcut (components/studio/StudioShortcuts.tsx): M mutes, M again unmutes.
  await off.page.locator('body').press('m');
  await expect(off.page.getByTitle(/^Unmute your mic/)).toBeVisible({ timeout: 15_000 });
  await off.page.locator('body').press('m');
  await expect(off.page.getByTitle(/^Mute your mic/)).toBeVisible({ timeout: 15_000 });
  await on.ctx.close();
  await off.ctx.close();
});
