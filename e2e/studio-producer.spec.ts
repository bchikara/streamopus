import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { test, expect, type Page } from './support/test';
import { E2E, E2E_PRODUCER, guestJoins, hostEntersStudio, mongo, newPerson, producerJoins, resetSession, SIGNED_OUT } from './support/helpers';
import { rendererToken } from './support/scenes';

/**
 * The producer seat (owner decisions 2026-11-24; Descript's Control Room):
 * a producer publishes no camera, is heard only through push-to-talk by the
 * target they pick, is listed "Not recorded" for everyone, and keeps the show
 * running when the host drops. The stream renderer never hears a producer.
 *
 * Host, guest, producer and the renderer each have their own browser context.
 */

function producerLink(): string {
  let token = mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).producerToken || "")`);
  if (!token) {
    token = `e2eprod${Date.now().toString(36)}`;
    mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{producerToken:"${token}"}})`);
  }
  return `/join/${token}`;
}

const producerId = (): string => mongo(`print(String(db.users.findOne({email:"${E2E_PRODUCER.email}"})._id))`);

/** Is a live audio element playing this person's voice on the page (components/studio/MediaAudioReceiver.tsx)? */
const hears = (page: Page, userId: string) => page.evaluate((id) => {
  const el = document.querySelector<HTMLAudioElement>(`audio[data-audio-from="${id}"]`);
  const stream = el?.srcObject instanceof MediaStream ? el.srcObject : null;
  return Boolean(stream && stream.getAudioTracks().some((t) => t.readyState === 'live'));
}, userId);

const rooms = () => new RoomServiceClient(process.env.LIVEKIT_HTTP_URL ?? 'http://localhost:7880', process.env.LIVEKIT_API_KEY ?? 'devkey', process.env.LIVEKIT_API_SECRET ?? 'secret');

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('producer talks only to the guest they pick, is listed Not recorded, and keeps the show going when the host leaves', async ({ page: host, browser }) => {
  test.setTimeout(480_000);
  await hostEntersStudio(host);

  const g = await newPerson(browser);
  await guestJoins(g.page, 'Grace');
  const p = await newPerson(browser);
  await producerJoins(p.page, producerLink());
  const pid = producerId();

  // The renderer, joined like egress: only people on stage, never a producer.
  const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, storageState: SIGNED_OUT });
  const egress = await rctx.newPage();
  await egress.goto(`/egress?url=${encodeURIComponent('ws://localhost:7880')}&token=${await rendererToken(E2E.sessionId)}`);

  // No camera: the producer publishes only a (muted) microphone.
  await expect.poll(async () => {
    const people = await rooms().listParticipants(E2E.sessionId);
    const me = people.find((x) => x.identity === pid);
    return me ? me.tracks.map((t) => t.source).sort().join(',') : 'absent';
  }, { timeout: 60_000 }).toBe(String(TrackSource.MICROPHONE));
  await expect(p.page.getByRole('button', { name: /Turn (on|off) your camera/ })).toHaveCount(0);

  // The guest sees the producer listed as not recorded: a line on the stage and the People panel.
  await expect(g.page.getByTestId('producers-line')).toContainText(`${E2E_PRODUCER.name} · producer · not recorded`, { timeout: 60_000 });
  await g.page.getByRole('tab', { name: 'People' }).first().click();
  await expect(g.page.getByTestId('people-not-recorded')).toContainText(E2E_PRODUCER.name);

  // Pick the guest as the talk target, then hold to talk.
  await p.page.getByTestId('producer-talk-target').click();
  await p.page.getByRole('menuitemradio', { name: /Grace/ }).click();
  const talk = p.page.getByTestId('producer-talk');
  await talk.hover();
  await p.page.mouse.down();
  await expect(g.page.getByTestId('talkback-chip')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => hears(g.page, pid), { timeout: 15_000 }).toBe(true);
  expect(await hears(host, pid)).toBe(false);
  await expect(host.getByTestId('talkback-chip')).toHaveCount(0);
  // The renderer plays only on-stage voices (the host): never the producer.
  const rendererAudio = await egress.locator('audio').count();
  expect(rendererAudio).toBeLessThanOrEqual(1);
  await p.page.mouse.up();
  await expect(g.page.getByTestId('talkback-chip')).toHaveCount(0, { timeout: 15_000 });

  // Recording runs, then the host closes the tab: producer and guest stay, the take keeps going.
  await p.page.getByRole('button', { name: 'Start recording' }).click();
  await expect.poll(() => mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).recordingActive)`), { timeout: 30_000 }).toBe('true');
  await host.close();
  await expect(g.page.getByTestId('host-away')).toContainText('The show goes on', { timeout: 60_000 });
  await expect(p.page.getByTestId('host-away')).toContainText('you have the show');
  await expect(g.page.getByRole('heading', { name: 'The show has ended' })).toHaveCount(0);
  expect(mongo(`print(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).recordingActive)`)).toBe('true');
  await expect(p.page.getByRole('tab', { name: 'People' })).toBeVisible();

  await p.page.getByRole('button', { name: /Stop/ }).first().click();
  await rctx.close();
  await g.ctx.close();
  await p.ctx.close();
});
