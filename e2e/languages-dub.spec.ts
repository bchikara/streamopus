import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn, API_URL } from './support/helpers';

/**
 * More languages (ai-more-languages), end to end with the local services:
 * a Spanish recording is added with the automatic transcript off
 * (UPLOAD_AUTO_TRANSCRIBE=false), the creator names Spanish in the "Spoken
 * language" picker before transcribing (the real Whisper service), then
 * translates into Hebrew (right to left) from the shared picker, downloads the
 * Hebrew captions as SRT (lines marked right to left), fixes one translated
 * line (the dub review) and sees the AI voice panel say honestly that no
 * voice here reads Hebrew. Every option in the pickers comes from
 * GET /api/languages, so nothing the services cannot do is offered.
 *
 * Needs: the transcription and translation services (their URLs in the
 * backend's env), and the backend started with UPLOAD_AUTO_TRANSCRIBE=false.
 */

const SAMPLE = path.resolve(__dirname, '../backend/src/utils/languages/__checks__/fixtures/speech-es.ogg');
const SHOW = 'E2E languages show';
const RLE = '‫';

async function api(page: Page, method: string, url: string, body?: unknown): Promise<Record<string, unknown>> {
  return page.evaluate(async ({ method, url, body, api }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return r.json() as Promise<Record<string, unknown>>;
  }, { method, url, body, api: API_URL });
}

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);

async function dropShow(page: Page) {
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) await api(page, 'DELETE', `/api/projects/${id}`);
}

test.use({ actionTimeout: 60_000 });

test('Spanish named before transcribing, Hebrew translation, SRT, and a fixed dub line', async ({ page }) => {
  test.setTimeout(900_000);
  await signIn(page);
  await page.goto('/dashboard/library');
  await dropShow(page);

  // The registry lists only what this server can do: Spanish to transcribe, Hebrew to translate into.
  const menu = await api(page, 'GET', '/api/languages') as { transcribe: { detect: boolean; languages: Array<{ code: string; tier: string }> }; translate: { languages: Array<{ code: string; rtl: boolean }> } };
  expect(menu.transcribe.detect).toBe(true);
  expect(menu.transcribe.languages.some((l) => l.code === 'es')).toBe(true);
  expect(menu.translate.languages.find((l) => l.code === 'he')?.rtl).toBe(true);
  // A language the provider cannot do is refused by the server too.
  const refused = await api(page, 'POST', '/api/recordings/000000000000000000000000/transcript', { language: 'tlh' });
  expect(refused.success).toBe(false);

  try {
    await page.getByRole('button', { name: 'Add recordings' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add recordings' });
    await sheet.getByRole('combobox').first().selectOption('__new__');
    await sheet.getByLabel('Name of the new show').fill(SHOW);
    await sheet.locator('input[type=file]').setInputFiles(SAMPLE);
    await sheet.getByRole('button', { name: /Add 1 file/ }).click();
    await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 120_000 });
    await page.getByRole('link', { name: /speech-es\.ogg E2E languages show/ }).click();
    await page.waitForURL(/\/dashboard\/library\/rec-/);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    const panel = page.getByRole('region', { name: 'Transcript' });

    // Detect is the default; the creator names Spanish instead.
    const spoken = panel.getByTestId('spoken-language');
    await expect(spoken).toBeVisible({ timeout: 120_000 });
    await expect(spoken.locator('option').first()).toHaveText('Detect automatically');
    await spoken.selectOption('es');
    await panel.getByRole('button', { name: 'Make the transcript' }).click();
    await expect(panel.getByTestId('spoken-language-line')).toContainText('Spoken in Spanish (chosen by you)', { timeout: 600_000 });
    await expect(panel.getByText(/pódcast|podcast/i).first()).toBeVisible();

    // Translate into Hebrew from the shared picker (only offered languages are in it).
    const to = panel.getByTestId('translate-to');
    await expect(to.locator('option[value="he"]')).toHaveCount(1);
    await expect(to.locator('option[value="es"]')).toHaveCount(0);
    await to.selectOption('he');
    const lines = panel.getByTestId('translation-line');
    await expect(lines.first()).toBeVisible({ timeout: 180_000 });
    await expect(panel.getByRole('combobox', { name: 'Language' })).toHaveValue('he');

    // Hebrew captions as SRT: right-to-left lines are marked so players lay them out right to left.
    const [download] = await Promise.all([page.waitForEvent('download'), panel.getByTestId('translation-srt').click()]);
    const file = await download.path();
    const srt = fs.readFileSync(file, 'utf8');
    expect(download.suggestedFilename()).toMatch(/-he\.srt$/);
    expect(srt).toMatch(/^1\n00:00:0\d,\d{3} --> 00:00:\d\d,\d{3}\n/);
    expect(srt).toContain(RLE);
    expect(srt).toMatch(/[֐-׿]/);

    // The dub review: fix one translated line before any voice is made; it is saved and used.
    await lines.first().getByTestId('translation-line-edit').click();
    const fixed = 'שלום לכולם, היום נדבר על פודקאסטים.';
    await lines.first().getByRole('textbox').fill(fixed);
    await lines.first().getByRole('button', { name: 'Save line' }).click();
    await expect(lines.first()).toContainText(fixed);
    await expect(lines.first()).toContainText('Fixed');
    const recId = new URL(page.url()).pathname.split('/rec-')[1]?.split(/[/?]/)[0] ?? '';
    const saved = await api(page, 'GET', `/api/recordings/${recId}/transcript`) as { transcript: { translations: Array<{ language: string; text: string; lines: Array<{ text: string; edited?: boolean }> }> } };
    const he = saved.transcript.translations.find((t) => t.language === 'he');
    expect(he?.lines[0].text).toBe(fixed);
    expect(he?.lines[0].edited).toBe(true);
    expect(he?.text.startsWith(fixed)).toBe(true);

    // The voice panel never reads Hebrew in an English voice: the local voices are English only here.
    const dub = panel.getByTestId('take-dub');
    await expect(dub).toBeVisible();
    await expect(dub.getByTestId('dub-no-voice').or(dub.getByTestId('dub-unavailable'))).toBeVisible();
  } finally {
    await dropShow(page);
  }
});
