import { test, expect } from './support/test';
import { E2E, bringOn, guestJoins, guestLeavesGreenRoom, hostEntersStudio, mongo, newPerson, resetSession, savedTracks } from './support/helpers';

/**
 * Audio-only (podcast) mode, end to end (components/studio/RecordOptions.tsx,
 * backend services/recordingMode.ts): the host turns it on beside Record, the
 * guest is told their camera is not recorded, cameras stay on screen but are
 * marked "Not recorded", a take saves one audio file per person and no video,
 * the switch is locked during the take, and the Library plays the take as
 * audio with one row per person. Lossless adds a WAV for each person.
 *
 * The server side has its own check without a browser:
 *   cd backend && npx tsx src/queues/__checks__/audio-only-take.check.ts
 */

const modeOff = () => mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{audioOnly:false}})`);
const sessionMode = () => mongo(`print(Boolean(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).audioOnly))`);

test.beforeEach(() => { resetSession(); modeOff(); });
// Other specs share this session and expect video takes.
test.afterEach(() => { resetSession(); modeOff(); });

test('audio only: switch, what the guest is told, a take with no video, and the Library', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');

  // Off to begin with: nothing claims audio only.
  await expect(guest.getByRole('status').filter({ hasText: 'Audio only' })).toHaveCount(0);

  // The host turns it on beside Record.
  await host.getByRole('button', { name: 'Recording options' }).click();
  const options = host.getByRole('dialog', { name: 'Recording options' });
  await expect(options.getByText('Each person’s camera and mic as their own track.')).toBeVisible();
  const audioSwitch = options.getByRole('switch', { name: 'Audio only' });
  await expect(audioSwitch).toHaveAttribute('aria-checked', 'false');
  await audioSwitch.click();
  await expect(audioSwitch).toHaveAttribute('aria-checked', 'true');
  // The guest's notice is a 5 s note (hooks/useRecordingModeSync.ts): read it now, not after the host's checks below.
  await expect(guest.getByText('Audio only is on. Cameras are not recorded.')).toBeVisible();
  await expect(options.getByText('Each person’s mic as their own audio file. No cameras or screens.')).toBeVisible();
  // The finished show is a video, so it is off and says why.
  await expect(options.getByRole('switch', { name: 'Also save the finished show' })).toBeDisabled();
  await expect(options.getByText('Not made in audio only: the finished show is a video.')).toBeVisible();
  await expect.poll(sessionMode).toBe('true');
  await host.screenshot({ path: test.info().outputPath('record-options.png') });
  await host.keyboard.press('Escape');

  // Everyone is told, without asking: the top line on both screens, a one-line notice for the guest.
  await expect(host.getByRole('status').filter({ hasText: 'Audio only' }).first()).toBeVisible();
  await expect(guest.getByRole('status').filter({ hasText: 'Audio only' }).first()).toBeVisible();
  // Cameras stay on so people see each other, and each picture says it is not recorded.
  // (The guest's People grid; the host is on the Program view, where the top line carries it.)
  await expect(guest.getByText('Not recorded', { exact: true }).first()).toBeVisible();

  // A camera that is off is a voice tile (initial and name), with no "Camera off" flag in this mode.
  await guest.getByTitle('Turn off your camera').click();
  await expect(guest.getByTitle('Turn on your camera')).toBeVisible();
  await expect(guest.locator('p', { hasText: /^Camera off$/ })).toHaveCount(0);
  // Only the host's picture (camera still on) keeps the tag; the guest's own voice tile has none.
  await expect(guest.getByText('Not recorded', { exact: true })).toHaveCount(1);
  await guest.screenshot({ path: test.info().outputPath('guest-voice-tile.png') });

  // The take.
  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording audio (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await expect(guest.getByRole('banner').getByText('Your mic is being recorded')).toBeVisible();
  // Locked during the take: a take is one mode from start to stop.
  await host.getByRole('button', { name: 'Recording options' }).click();
  await expect(options.getByRole('switch', { name: 'Audio only' })).toBeDisabled();
  await expect(options.getByText(/Audio only is locked during a take/)).toBeVisible();
  await host.keyboard.press('Escape');
  await host.screenshot({ path: test.info().outputPath('recording-audio.png') });
  await host.waitForTimeout(10_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  // One audio file each, nothing with a picture, nothing left processing, the two in line.
  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  expect(tracks.length, JSON.stringify(tracks)).toBe(2);
  expect(tracks.every((t) => t.type === 'audio' && t.status === 'ready' && t.format.startsWith('audio/')), JSON.stringify(tracks)).toBe(true);
  const h = tracks.find((t) => t.name === 'E2E Test Host'); const g = tracks.find((t) => t.name === 'E2E Guest');
  expect(h && g, JSON.stringify(tracks)).toBeTruthy();
  expect(h!.duration).toBeGreaterThan(8);
  expect(Math.abs(h!.duration - g!.duration)).toBeLessThan(1.5);
  const rec = JSON.parse(mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${started})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify({id:String(r._id),audioOnly:Boolean(r.audioOnly),thumbnail:Boolean(r.thumbnail)}))`)) as { id: string; audioOnly: boolean; thumbnail: boolean };
  expect(rec).toMatchObject({ audioOnly: true, thumbnail: false });
  await ctx.close();

  // The Library: the take plays as audio, one row per person, and the files say what they are.
  await host.goto(`/dashboard/library/${E2E.sessionId}`);
  // The shared session holds earlier takes too: pick this one (the newest) when there is a picker.
  // A fresh database (CI) has only this take, and the Library shows no picker for a single take.
  const picker = host.getByRole('list', { name: 'Takes' });
  const player = host.getByRole('region', { name: 'Audio take' });
  await expect(picker.or(player).first()).toBeVisible({ timeout: 60_000 });
  if (await picker.isVisible()) await picker.getByRole('button').last().click();
  await expect(player).toBeVisible({ timeout: 60_000 });
  await expect(player.getByRole('listitem')).toHaveCount(2);
  await expect(player.getByText('E2E Test Host')).toBeVisible();
  await expect(player.getByText('E2E Guest')).toBeVisible();
  await player.getByRole('button', { name: 'Play' }).click();
  await expect.poll(() => player.locator('audio').evaluateAll((els) => els.every((a) => !(a as HTMLAudioElement).paused && (a as HTMLAudioElement).currentTime > 1)), { timeout: 20_000 }).toBe(true);
  await player.getByRole('button', { name: 'Mute E2E Guest' }).click();
  await expect(player.getByRole('button', { name: 'Unmute E2E Guest' })).toBeVisible();
  await player.getByRole('button', { name: 'Pause' }).click();
  await expect(player.getByRole('alert')).toHaveCount(0);
  await host.screenshot({ path: test.info().outputPath('library-audio-take.png') });

  await host.getByRole('tab', { name: 'Files' }).click();
  const files = host.getByRole('region', { name: /Take \d+ files/ }).last();
  await expect(files.getByText(/Audio only/)).toBeVisible();
  await expect(files.getByRole('listitem')).toHaveCount(2);
  await expect(files.getByText(/Microphone · (Opus \(WebM\)|AAC \(M4A\))/).first()).toBeVisible();
  const href = await files.getByRole('link', { name: /Download/ }).first().getAttribute('href');
  expect(decodeURIComponent(href ?? '')).toMatch(/\?download=.+ - Take \d+ - Microphone$/);
});

test('audio only with Lossless: each person also gets a WAV, and the guest is told in the green room', async ({ page: host, browser }) => {
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{audioOnly:true}})`);
  await hostEntersStudio(host);
  await expect(host.getByRole('status').filter({ hasText: 'Audio only' }).first()).toBeVisible();
  await host.getByRole('button', { name: 'More', exact: true }).first().click();
  await host.getByRole('menuitem', { name: /Settings/ }).click();
  await expect(host.getByText(/This session records audio only/)).toBeVisible();
  await host.getByText('Adds a WAV copy, ~350 MB an hour').click();
  await host.keyboard.press('Escape');

  // The guest reads it on the invite page and again in the green room, before anything is switched on.
  const { ctx, page: guest } = await newPerson(browser);
  await guest.goto(E2E.guestLink);
  await expect(guest.getByText('Only your voice is recorded, never your camera.')).toBeVisible({ timeout: 120_000 });
  await guest.getByLabel('Your name').fill('E2E Guest');
  await guest.getByRole('button', { name: /Join now/i }).click();
  await expect(guest.getByText('Your camera is optional and is never recorded.')).toBeVisible({ timeout: 120_000 });
  await guestLeavesGreenRoom(guest);
  await bringOn(host, 'E2E Guest');

  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording audio (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(8000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  expect(tracks.every((t) => t.type === 'audio'), JSON.stringify(tracks)).toBe(true);
  for (const who of ['E2E Test Host', 'E2E Guest']) {
    const mine = tracks.filter((t) => t.name === who);
    const wav = mine.find((t) => t.format === 'audio/wav');
    const mic = mine.find((t) => t.format !== 'audio/wav');
    expect(wav && mic, `${who}: ${JSON.stringify(tracks)}`).toBeTruthy();
    expect(Math.abs(wav!.duration - mic!.duration), `${who} WAV ${wav!.duration}s vs mic ${mic!.duration}s`).toBeLessThan(1);
  }
  await ctx.close();
});
