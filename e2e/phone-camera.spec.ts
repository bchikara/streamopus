import { test, expect, type Page } from './support/test';
import { API_URL, E2E, hostEntersStudio, mongo, resetSession, SIGNED_OUT } from './support/helpers';

/**
 * "Use your phone as a camera" (tracker live-multi-camera; backend
 * services/phoneCamera.ts, frontend components/phoneCamera). Chrome's fake
 * camera stands in for the phone, at 390 px wide.
 *
 * The host opens Add phone camera, a second context opens the link: the phone
 * joins as the host's second camera (not a participant tile), the crew puts it
 * on stage (seated after the host), a take records it on the phone and
 * uploads it as its own track, which the editor lists as another angle. The
 * link cannot be used again, and leaving the studio turns the phone off.
 */

test.beforeEach(() => {
  resetSession();
  mongo(`db.phonecameras.deleteMany({sessionId:ObjectId("${E2E.sessionId}")})`);
});

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, storageState: SIGNED_OUT };

async function openPhoneCamera(host: Page): Promise<string> {
  // The camera button's menu (Meet / Zoom put camera choices there).
  await host.getByRole('button', { name: 'Camera settings' }).click();
  await host.getByTestId('add-phone-camera').click();
  const dialog = host.getByTestId('phone-camera-dialog');
  await expect(dialog).toHaveAttribute('data-state', 'waiting', { timeout: 30_000 });
  const url = await host.getByTestId('phone-qr').getAttribute('data-qr-text');
  expect(url, 'the QR code carries the link').toMatch(/\/c\/[A-Za-z0-9_-]{22}$/);
  await expect(host.getByTestId('phone-camera-link')).toHaveText(url!.replace(/^https?:\/\//, ''));
  return url!;
}

const phoneRow = () => JSON.parse(mongo(`print(JSON.stringify(db.phonecameras.find({sessionId:ObjectId("${E2E.sessionId}")}).sort({createdAt:-1}).limit(1).toArray()[0] || null))`)) as { onStage?: boolean; revokedAt?: string; revokeReason?: string; claimedAt?: string } | null;

test('a phone joins as the host’s second camera, goes on stage, records its own track, and stops when the host leaves', async ({ page: host, browser }) => {
  test.setTimeout(600_000);
  await hostEntersStudio(host);
  const url = await openPhoneCamera(host);

  const phoneCtx = await browser.newContext(PHONE);
  const phone = await phoneCtx.newPage();
  await phone.goto(url);
  await expect(phone.getByTestId('phone-camera-status')).toContainText('second camera', { timeout: 90_000 });
  await expect(phone.getByTestId('phone-camera')).toHaveAttribute('data-room', 'live');
  await expect(phone.getByRole('radio', { name: 'Front' })).toBeVisible();
  await expect(phone.getByRole('button', { name: 'Flip camera' })).toBeVisible();

  // The studio: connected, the phone's own picture, and no extra participant tile.
  await expect(host.getByTestId('phone-camera-dialog')).toHaveAttribute('data-state', 'connected', { timeout: 30_000 });
  await expect.poll(() => host.getByTestId('my-phone-preview').evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 30_000 }).toBeGreaterThan(0);
  // Only one person in the room for the studio: the phone is a camera, not a participant.
  await expect(host.getByText(/phone:/)).toHaveCount(0);

  // The link is single use: a second phone gets the closed page.
  const other = await (await browser.newContext(PHONE)).newPage();
  await other.goto(url);
  await expect(other.getByTestId('phone-camera-closed')).toBeVisible({ timeout: 60_000 });
  await other.context().close();
  const again = await host.request.post(`${API_URL}/api/phone-cameras/claim`, { data: { token: url.split('/').pop() } });
  expect(again.status()).toBe(410);

  // On stage: the crew's switch; the stage seats the phone right after the host.
  await host.getByTestId('my-phone-on-stage').click();
  await expect.poll(() => phoneRow()?.onStage, { timeout: 20_000 }).toBe(true);
  const hostId = mongo(`print(String(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).userId))`);
  const seats = await host.evaluate(async ({ api, sid }) => {
    const r = await fetch(`${api}/api/phone-cameras/session/${sid}`, { credentials: 'include' });
    return (await r.json()) as { phones?: Array<{ userId: string; onStage: boolean }> };
  }, { api: API_URL, sid: E2E.sessionId });
  expect(seats.phones).toEqual([{ userId: hostId, onStage: true }]);
  await host.keyboard.press('Escape');

  // A take: the phone records its own copy and uploads it.
  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await expect(phone.getByTestId('phone-camera')).toHaveAttribute('data-recording', 'yes', { timeout: 20_000 });
  await expect(phone.getByTestId('phone-camera-status')).toContainText('Recording');
  await host.waitForTimeout(12_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  const phoneTrack = () => JSON.parse(mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${started})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify(r ? {rid:String(r._id), status:r.status, part:(r.takeParts||{})["phone-${hostId}"]||null, t:db.tracks.findOne({recordingId:r._id,sourceId:/-phone$/},{type:1,sourceType:1,status:1,duration:1,participantId:1})} : null))`)) as { rid: string; status: string; part: { status: string } | null; t: { type: string; sourceType: string; status: string; duration: number; participantId: string } | null } | null;
  await expect.poll(() => phoneTrack()?.part?.status ?? 'none', { timeout: 180_000, intervals: [4000] }).toBe('ready');
  const take = phoneTrack()!;
  expect(take.t, 'the phone track exists').toBeTruthy();
  expect(take.t!.type).toBe('video');
  expect(take.t!.sourceType).toBe('camera');
  expect(String(take.t!.participantId)).toBe(hostId);
  expect(take.t!.duration).toBeGreaterThan(5);
  const segs = Number(mongo(`print(db.multipartuploads.countDocuments({recordingClientId:{$exists:true},streamType:"phone",status:"completed",phoneCameraId:{$exists:true}}))`));
  expect(segs).toBeGreaterThan(0);

  // The editor lists it as another angle of the host.
  await expect.poll(() => phoneTrack()?.status, { timeout: 120_000, intervals: [4000] }).toBe('ready');
  const edit = await host.evaluate(async ({ api, rid }) => {
    const made = await fetch(`${api}/api/edits`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recordingId: rid }) });
    const id = ((await made.json()) as { edit?: { id?: string; _id?: string } }).edit;
    const got = await fetch(`${api}/api/edits/${id?.id ?? id?._id}`, { credentials: 'include' });
    return (await got.json()) as { source?: { people?: Array<{ id: string; angles?: unknown[] }> } };
  }, { api: API_URL, rid: take.rid });
  const me = edit.source?.people?.find((p) => p.id === hostId);
  expect(me?.angles?.length, JSON.stringify(edit.source?.people)).toBe(1);

  // The host leaves: the phone is turned off and says so.
  await host.getByRole('button', { name: /^Leave|^End/ }).first().click();
  const leave = host.getByRole('button', { name: /Leave the studio|^Leave$/ }).last();
  if (await leave.isVisible().catch(() => false)) await leave.click();
  await expect.poll(() => phoneRow()?.revokedAt ? phoneRow()?.revokeReason : 'open', { timeout: 60_000 }).toMatch(/left|ended|closed/);
  await expect(phone.getByTestId('phone-camera-closed')).toBeVisible({ timeout: 60_000 });
  await phoneCtx.close();
});
