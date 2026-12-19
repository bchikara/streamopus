import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { API, api } from './support/editor';

/**
 * Enhance audio in the Library (components/tape/library/TakeEnhance.tsx,
 * backend services/audioEnhance/) on a generated 20 s voice-like file with fan
 * noise, uploaded into a new show. On the session page: the Sound card offers
 * Enhance audio for the Podcast target; it works in place (no dialog) and shows
 * the A/B switch, the result line in LUFS, "original is kept" and a FLAC
 * download; the API reports the master at -16 LUFS within 0.5; both previews
 * play (audio/mp4) and the download redirects to a signed link. The show is
 * deleted after (which removes the enhanced files with the take).
 *
 * Written with the feature; not run yet (the browser suite runs on the main
 * checkout's live servers, which do not have this branch).
 */

const SHOW = `E2E enhance ${Date.now()}`;

function makeClip(dir: string): string {
  const file = path.join(dir, 'enhance.m4a');
  const voice = '(sin(2*PI*140*t+3*sin(2*PI*5*t))+0.5*sin(2*PI*280*t)+0.3*sin(2*PI*560*t))*0.04*(0.55+0.45*sin(2*PI*4*t))*lt(mod(t,3),2)';
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${voice}':s=48000:d=20`,
    '-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.008:seed=4:r=48000:d=20', '-filter_complex', '[0][1]amix=inputs=2:normalize=0', '-c:a', 'aac', '-b:a', '128k', file]);
  return file;
}

async function upload(page: Page, file: string, showId: string): Promise<void> {
  const b64 = fs.readFileSync(file).toString('base64');
  const status = await page.evaluate(async ([data, name, show, base]) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'audio/mp4' }), name);
    form.append('projectId', show);
    form.append('name', name);
    const r = await fetch(`${base}/api/upload`, { method: 'POST', credentials: 'include', body: form });
    return r.status;
  }, [b64, path.basename(file), showId, API] as const);
  expect(status).toBeLessThan(300);
}

interface Rec { id: string; prep?: { editable: boolean } }
async function takeOf(page: Page, showId: string): Promise<Rec | undefined> {
  const items = ((await api(page, 'GET', '/api/library')).body as unknown as { items?: Array<{ showId: string; takes: Rec[] }> }).items ?? [];
  return items.filter((i) => i.showId === showId).flatMap((i) => i.takes)[0];
}

interface Summary { voices: number; renditions: Array<{ target: string; status: string; measured?: { after: { lufs: number; truePeak: number } } }> }

test('enhance audio: one click, A/B, loudness on target, original kept', async ({ page }) => {
  test.setTimeout(600_000);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-enhance-'));
  await signIn(page);
  const made = await api(page, 'POST', '/api/projects', { name: SHOW });
  const showId = (made.body as unknown as { show?: { id: string } }).show?.id ?? '';
  expect(showId).toBeTruthy();
  try {
    await upload(page, makeClip(work), showId);
    await expect.poll(async () => (await takeOf(page, showId))?.prep?.editable ?? false, { timeout: 180_000 }).toBe(true);
    const takeId = (await takeOf(page, showId))!.id;

    await page.goto(`/dashboard/library/rec-${takeId}`);
    const card = page.getByTestId('take-enhance');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card.getByRole('radio', { name: 'Podcast' })).toHaveAttribute('aria-checked', 'true');
    await card.getByTestId('enhance-start').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(card.getByTestId('enhance-ready')).toBeVisible({ timeout: 300_000 });
    await expect(card.getByText(/LUFS, peaks at/)).toBeVisible();
    await expect(card.getByText('Your original recording is kept as it was.')).toBeVisible();
    await expect(card.getByTestId('enhance-hear-enhanced')).toHaveAttribute('aria-checked', 'true');
    await card.screenshot({ path: test.info().outputPath('enhance-card.png') });
    await card.getByRole('radio', { name: 'Original' }).click();
    await expect(card.getByRole('radio', { name: 'Original' })).toHaveAttribute('aria-checked', 'true');
    await expect(card.getByTestId('enhance-download')).toContainText('FLAC');
    await page.screenshot({ path: test.info().outputPath('enhance-ready.png') });

    const sum = (await api(page, 'GET', `/api/recordings/${takeId}/enhance-audio`)).body as unknown as Summary;
    const pod = sum.renditions.find((r) => r.target === 'podcast');
    expect(pod?.status).toBe('ready');
    expect(Math.abs((pod?.measured?.after.lufs ?? 0) + 16)).toBeLessThanOrEqual(0.5);
    expect(pod?.measured?.after.truePeak ?? 0).toBeLessThanOrEqual(-0.7);
    for (const file of ['after', 'before']) {
      const r = await page.request.get(`${API}/api/recordings/${takeId}/enhance-audio/podcast/${file}`);
      expect(r.status()).toBe(200);
      expect(r.headers()['content-type']).toContain('audio/mp4');
    }
    const dl = await page.request.get(`${API}/api/recordings/${takeId}/enhance-audio/podcast/download`, { maxRedirects: 0 });
    expect(dl.status()).toBe(302);
  } finally {
    if (showId) await api(page, 'DELETE', `/api/projects/${showId}`);
    fs.rmSync(work, { recursive: true, force: true });
  }
});
