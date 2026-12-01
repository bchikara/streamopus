import { execFileSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api } from './support/editor';

/**
 * Several files of one moment added together as one take
 * (components/tape/library/AddRecordings.tsx "Together, same moment",
 * backend services/multitrack/):
 * - a mic WAV (Alice) and a camera MP4 (Bob) made from one sound, the
 *   camera's sound 1.234 s later and at 44.1 kHz;
 * - each file is given a person and what it is; "Syncing by sound…" shows,
 *   then each file with how sure the match is;
 * - the take is one recording with two people, the mic padded by 1.234 s
 *   (within 1 ms);
 * - Bob's camera moved one frame later by hand: the take is built again and
 *   checked against the sound once more (about one frame off by its sound);
 * - the transcript starts by itself.
 * Everything goes into a new show that is deleted at the end.
 */

const SHOW = `E2E multitrack ${Date.now()}`;
const SOUND = "anoisesrc=d=40:c=pink:r=48000:seed=7,volume='if(lt(mod(t*2.3\\,1)\\,0.45)\\,0.6\\,0.02)':eval=frame";

function makeFixtures(): { mic: string; cam: string } {
  const mic = test.info().outputPath('Alice mic.wav');
  const cam = test.info().outputPath('Bob camera.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', SOUND, '-c:a', 'pcm_s16le', mic]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30', '-f', 'lavfi', '-i', SOUND, '-t', '41',
    '-filter_complex', '[1:a]adelay=1234:all=1,aresample=44100[a]', '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', cam]);
  return { mic, cam };
}

interface SyncFile { slot: number; person: string; role: string; found?: boolean; offsetMs?: number; nudgeMs: number; checkMs?: number; reference: boolean }
interface Sync { state: string; files: SyncFile[] }
interface Item { key: string; showId: string; showName: string; takes: Array<{ id: string; tracks?: Array<{ person: string }> }> }

const ofShow = async (page: Page): Promise<Item[]> => (((await api(page, 'GET', '/api/library')).body as unknown as { items?: Item[] }).items ?? []).filter((i) => i.showName === SHOW);
const syncOf = async (page: Page, id: string): Promise<Sync> => ((await api(page, 'GET', `/api/recordings/${id}/multitrack`)).body as unknown as { multitrack: Sync }).multitrack;

test('multitrack: a mic and a camera of one moment become one take, synced by sound, nudged by a frame', async ({ page }) => {
  test.setTimeout(900_000);
  await signIn(page);
  const files = makeFixtures();
  let showId = '';
  try {
    await page.goto('/dashboard/library');
    await page.getByRole('button', { name: 'Add recordings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add recordings' });
    await dialog.getByLabel('Show').selectOption({ label: 'New show…' });
    await dialog.getByLabel('Name of the new show').fill(SHOW);
    await dialog.locator('input[type=file]').setInputFiles([files.mic, files.cam]);
    await dialog.getByRole('radio', { name: 'Together, same moment' }).click();
    await dialog.getByLabel('Who is in Alice mic.wav').fill('Alice');
    await dialog.getByLabel('Who is in Bob camera.mp4').fill('Bob');
    await expect(dialog.getByLabel('What Alice mic.wav is')).toHaveValue('mic');
    await expect(dialog.getByLabel('What Bob camera.mp4 is')).toHaveValue('camera');
    await dialog.getByRole('button', { name: 'Add as one recording' }).click();
    await expect(dialog.getByText(/Syncing by sound|Waiting for every file/).first()).toBeVisible({ timeout: 120_000 });
    const list = dialog.getByRole('list', { name: 'Files in this take' });
    await expect(list).toBeVisible({ timeout: 300_000 });
    await page.screenshot({ path: test.info().outputPath('synced.png') });

    const items = await ofShow(page);
    expect(items).toHaveLength(1);
    showId = items[0].showId;
    const takeId = items[0].takes[0].id;
    const sync = await syncOf(page, takeId);
    const mic = sync.files.find((f) => f.person === 'Alice')!;
    const cam = sync.files.find((f) => f.person === 'Bob')!;
    process.stdout.write(`\n[sync] mic starts at ${mic.offsetMs} ms, camera at ${cam.offsetMs} ms\n`);
    expect(mic.found && cam.found).toBe(true);
    expect(Math.abs((mic.offsetMs ?? 0) - 1234)).toBeLessThan(1);
    expect(cam.offsetMs).toBe(0);
    // Tracks and their people come with the item itself (the list leaves tracks out).
    const detail = (await api(page, 'GET', `/api/library/${items[0].key}`)).body as unknown as { item?: { takes: Array<{ tracks?: Array<{ person: string }> }> } };
    expect(new Set((detail.item?.takes[0].tracks ?? []).map((t) => t.person))).toEqual(new Set(['Alice', 'Bob']));

    // Alice's mic one frame later, by hand: built again, checked again. (Bob's camera is the reference the others
    // are placed on, so it has no nudge buttons.)
    const row = list.getByRole('listitem').filter({ hasText: 'Alice' });
    await row.getByRole('button', { name: 'One frame later' }).click();
    // Wait for the server to take the nudge: polled before that, the state is still the earlier 'ready'.
    const nudged = page.waitForResponse((r) => r.url().includes(`/api/recordings/${takeId}/multitrack/nudge`) && r.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Apply and check again' }).click();
    expect((await nudged).ok()).toBe(true);
    await expect.poll(async () => (await syncOf(page, takeId)).state, { timeout: 300_000 }).toBe('ready');
    const after = (await syncOf(page, takeId)).files.find((f) => f.person === 'Alice')!;
    process.stdout.write(`[nudge] mic moved ${after.nudgeMs} ms; by its sound ${after.checkMs} ms off\n`);
    expect(Math.abs(after.nudgeMs - 33.3)).toBeLessThan(0.2);
    expect(Math.abs((after.checkMs ?? 0) - 33.3)).toBeLessThan(1.5);

    await expect.poll(async () => ((await api(page, 'GET', `/api/recordings/${takeId}/transcript`)).body as unknown as { status: string }).status, { timeout: 180_000 }).toMatch(/queued|processing|ready/);
    await dialog.getByRole('button', { name: 'Done' }).click();
  } finally {
    if (!showId) showId = (await ofShow(page))[0]?.showId ?? '';
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
