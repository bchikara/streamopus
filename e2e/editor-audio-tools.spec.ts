import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed, saved, seek, undo } from './support/editor';

/**
 * Audio tools in the editor (lib/edit/voiceFx.ts, volumeKeys.ts, loudness.ts; player/voiceChain.ts,
 * meter.ts; sound/VoiceRow.tsx, timeline/LevelLine.tsx, preview/MixMeter.tsx) on the test account's
 * two-person video take: in People, pick Voice boost for the first person and turn their noise gate
 * on, play and see the live level bar and the gate's level read from the player; set the threshold;
 * pick clip 1, Alt-click its volume line twice and drag the second point down, nudge it with the
 * keyboard, delete it with Delete; play and read the mix meter (peaks and LUFS shown, the preview's
 * own reading in range); undo; reload and find every setting kept.
 * Everything made is named "E2E audio tools" and deleted at the end.
 * NOT RUN YET (written next to the feature; run it with the dev servers up).
 */

const NAME = 'E2E audio tools';
type Clip = { id: string; start: number; end: number; audio?: { volume?: number; keys?: Array<[number, number]> } };
type Doc = { clips: Clip[]; people: Record<string, { voice?: { eq?: string; gate?: number } }> };
type Reading = { peak: [number, number]; shortTerm: number; momentary: number; clipped: boolean } | null;
type Player = { play(): void; pause(): void; readMeter(): Reading; voiceLevels(): Record<string, number> };

const docOf = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as Doc;
const player = <T,>(page: Page, fn: (p: Player) => T) => page.evaluate(`(${fn.toString()})(window.__cuePlayer)`) as Promise<T>;
const clipBlock = (page: Page, i: number) => page.getByTestId('edit-clip').nth(i);

test('editor audio tools: voice EQ, noise gate, volume points, mix meter, undo, reload', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const take = findVideoTake();
  test.skip(!take, 'needs a two-person video take on the test account');
  await removeEditsNamed(page, take, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: take, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  try {
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);

    // ---- People: Voice boost and a noise gate on the first person.
    await page.getByRole('tab', { name: 'People' }).click();
    const voice = page.getByTestId('edit-person-voice').first();
    await expect(voice).toBeVisible();
    await voice.getByTestId('edit-voice-eq').selectOption('boost');
    await voice.getByTestId('edit-voice-gate').click();
    await expect(voice.getByTestId('edit-voice-gate')).toHaveAttribute('aria-pressed', 'true');
    await voice.getByTestId('edit-voice-threshold').fill('-45');
    await voice.getByTestId('edit-voice-threshold').blur();
    await saved(page);
    let doc = await docOf(page, id);
    const person = Object.keys(doc.people).find((k) => doc.people[k].voice);
    expect(person).toBeTruthy();
    expect(doc.people[person!].voice).toEqual({ eq: 'boost', gate: -45 });

    // Playing: the level bar moves and the player reads the level the gate sees.
    await seek(page, 2);
    await player(page, (p) => p.play());
    await page.waitForTimeout(3500);
    const levels = await player(page, (p) => p.voiceLevels());
    expect(Object.keys(levels).length).toBeGreaterThan(0);
    await expect(voice.getByTestId('edit-voice-level').locator('div').first()).toBeVisible();

    // ---- The mix meter while playing: a reading with peaks under full scale and a loudness number.
    const reading = await player(page, (p) => p.readMeter());
    expect(reading).not.toBeNull();
    expect(reading!.peak[0]).toBeGreaterThan(0);
    expect(reading!.shortTerm).toBeGreaterThan(-70);
    expect(reading!.shortTerm).toBeLessThan(0);
    await expect(page.getByTestId('edit-mix-lufs')).not.toHaveText('– LUFS');
    await player(page, (p) => p.pause());
    await expect(page.getByTestId('edit-mix-lufs')).toHaveText('– LUFS');

    // ---- Volume points on clip 1: Alt-click its line twice, drag the second point down.
    await clipBlock(page, 0).locator('[data-role="grip"]').click();
    const line = clipBlock(page, 0).locator('[data-level-line]');
    await expect(line).toBeAttached();
    const box = (await clipBlock(page, 0).boundingBox())!;
    const lineBox = (await clipBlock(page, 0).getByTestId('edit-level-line').boundingBox())!;
    // The line sits at 100% (the middle of the drawing) on an untouched clip.
    const y = lineBox.y + lineBox.height / 2;
    await page.keyboard.down('Alt');
    await page.mouse.click(box.x + box.width * 0.3, y);
    await page.mouse.move(box.x + box.width * 0.6, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, y + lineBox.height * 0.25, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up('Alt');
    await expect(clipBlock(page, 0).getByTestId('edit-level-point')).toHaveCount(2);
    await saved(page);
    doc = await docOf(page, id);
    const keys = doc.clips[0].audio?.keys ?? [];
    expect(keys).toHaveLength(2);
    expect(keys[0][1]).toBeCloseTo(1, 2);
    expect(keys[1][1]).toBeLessThan(0.8);
    expect(keys[1][0]).toBeGreaterThan(keys[0][0]);

    // Keyboard: Up raises the second point by 1 dB; Delete removes it.
    const second = clipBlock(page, 0).getByTestId('edit-level-point').nth(1);
    await second.focus();
    await page.keyboard.press('ArrowUp');
    await saved(page);
    const raised = (await docOf(page, id)).clips[0].audio!.keys![1][1];
    expect(raised / keys[1][1]).toBeCloseTo(10 ** (1 / 20), 2);
    await second.focus();
    await page.keyboard.press('Delete');
    await expect(clipBlock(page, 0).getByTestId('edit-level-point')).toHaveCount(1);
    await undo(page);
    await expect(clipBlock(page, 0).getByTestId('edit-level-point')).toHaveCount(2);
    await saved(page);

    // The inspector says how many there are.
    await page.getByTestId('edit-clip-sound-open').click();
    await expect(page.getByTestId('edit-volume-points')).toContainText('2 volume points');

    // ---- Reload: everything kept.
    await page.reload();
    await editorUp(page);
    await expect(clipBlock(page, 0).getByTestId('edit-level-point')).toHaveCount(2);
    await page.getByRole('tab', { name: 'People' }).click();
    await expect(page.getByTestId('edit-person-voice').first().getByTestId('edit-voice-eq')).toHaveValue('boost');
    await page.screenshot({ path: test.info().outputPath('audio-tools.png') });
  } finally {
    await api(page, 'DELETE', `/api/edits/${id}`);
  }
});
