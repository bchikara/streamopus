import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { API_URL, E2E, mongo, signIn } from './support/helpers';

/**
 * Workspace brand kits and version history (tracker collab-brand-kit, collab-versions).
 *
 * Brand kit: a kit made the workspace default shows up on a NEW setup (its Brand tab, badge and
 * picker), in a clip's caption preview (the spoken word in the kit's accent, not Cue's lime) and
 * on the webinar registration page (accent and logo); a file named .woff2 that is not a font is
 * refused, a real font signature is added to the kit.
 * Versions: a setup edited three times (each a minute apart, the clock moved back in the
 * database rather than waited for) lists the Original and three versions with their summaries;
 * restoring version 1 brings its scenes back as a NEW version ("Restored from Version 1") and
 * the later versions stay.
 *
 * Needs ffmpeg (a short take is made here). Everything it makes is removed at the end.
 */

test.setTimeout(360_000);

const ACCENT = '#2457FF';
const SHOW = 'E2E brand kit show';
const FILE = path.join(os.tmpdir(), 'e2e-brand-kit.mp4');
const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API_URL, method, url, body });
}

async function uploadLogo(page: Page): Promise<string> {
  return page.evaluate(async (api) => {
    const c = document.createElement('canvas');
    c.width = 120; c.height = 40;
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    g.fillStyle = '#2457FF'; g.fillRect(0, 0, 120, 40);
    const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b as Blob), 'image/png'));
    const form = new FormData();
    form.append('file', new File([blob], 'logo.png', { type: 'image/png' }));
    form.append('want', 'image');
    const r = await fetch(`${api}/api/setups/assets`, { method: 'POST', credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }, body: form });
    return String(((await r.json()) as { url?: string }).url ?? '');
  }, API_URL);
}

const scenesWith = (text: string) => [{ id: 'live', name: 'Live', layers: [{
  id: 'lt', type: 'text', name: 'Lower third', x: 5, y: 80, w: 50, h: 10, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0,
  visible: true, locked: false, flipH: false, flipV: false, volume: 1, muted: false, filters: [], props: { text },
}] }];

async function seedClip(page: Page): Promise<{ recId: string }> {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x202020:size=1280x720:rate=15:duration=20', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20',
    '-c:v', 'libx264', '-crf', '32', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', FILE]);
  await page.goto('/dashboard/library');
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption('__new__');
  await sheet.getByLabel('Name of the new show').fill(SHOW);
  await sheet.locator('input[type=file]').setInputFiles(FILE);
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });
  const recId = mongo(`print(db.recordings.findOne({projectId:ObjectId("${showId()}")})._id.toString())`);
  await expect.poll(() => mongo(`print(db.tracks.countDocuments({recordingId:ObjectId("${recId}"),type:"video",status:"ready"}))`), { timeout: 120_000 }).toBe('1');
  const words = Array.from({ length: 30 }, (_, k) => `{start:${2 + k * 0.5},end:${2 + k * 0.5 + 0.4},text:"${['Brand', 'kits', 'go', 'everywhere', 'now.'][k % 5]}"}`).join(',');
  mongo(`const r=ObjectId("${recId}"); db.transcripts.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:20,translations:[],generatedAt:new Date(),fullText:"",words:[${words}]});
    db.clips.insertOne({recordingId:r,projectId:ObjectId("${showId()}"),userId:${user()},startSec:2,endSec:12,transcript:"Brand kits go everywhere now.",title:"A branded moment",score:80,
      signals:{paceRatio:1,hookCount:1,questionCount:0,meanConfidence:0.9,durationSec:10},status:"suggested",detectorVersion:"e2e-brand-kit",createdAt:new Date(),updatedAt:new Date()})`);
  return { recId };
}

async function cleanUp(page: Page, ids: { setup?: string; brand?: string; session?: string }): Promise<void> {
  if (ids.setup) await api(page, 'DELETE', `/api/setups/${ids.setup}`);
  if (ids.brand) await api(page, 'DELETE', `/api/brands/${ids.brand}`);
  if (ids.session) await api(page, 'DELETE', `/api/sessions/${ids.session}`);
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) {
    const recs = mongo(`print(db.recordings.find({projectId:ObjectId("${id}")}).toArray().map(r=>'ObjectId("'+r._id+'")').join(","))`);
    await api(page, 'DELETE', `/api/projects/${id}`);
    if (recs) mongo(`db.clips.deleteMany({recordingId:{$in:[${recs}]}}); db.transcripts.deleteMany({recordingId:{$in:[${recs}]}})`);
  }
}

test('workspace brand kit on a new setup, a clip caption and the webinar page; setup history with restore as a new version', async ({ page }) => {
  await signIn(page);
  const stamp = Date.now();
  const ids: { setup?: string; brand?: string; session?: string } = {};
  try {
    // A kit made the workspace default.
    const logo = await uploadLogo(page);
    const made = await api(page, 'POST', '/api/brands', { name: `E2E kit ${stamp}`, colors: { accent: ACCENT, primary: '#FFFFFF', background: '#0B1F4D', surface: '#22325A', text: '#FFFFFF' }, fonts: { heading: 'Poppins', body: 'Inter' }, logo, voice: 'Short and warm.' });
    expect(made.status).toBe(201);
    ids.brand = String((made.json.brand as { id: string }).id);
    expect((await api(page, 'POST', `/api/brands/${ids.brand}/default`, {})).status).toBe(200);

    // A new setup wears it.
    const setup = await api(page, 'POST', '/api/setups', { name: `E2E branded ${stamp}`, scenes: scenesWith('Version one') });
    expect(setup.status).toBe(201);
    const s = setup.json.setup as { id: string; brandId: string | null; scenesRev: number };
    ids.setup = s.id;
    expect(s.brandId).toBe(ids.brand);
    await page.goto(`/dashboard/setups?setup=${s.id}&mode=brand`);
    await expect(page.getByLabel('Brand for this setup')).toHaveValue(ids.brand);
    await expect(page.getByTestId('brand-default')).toBeVisible();
    await expect(page.getByTestId('brand-contrast-ok').or(page.getByTestId('brand-contrast-issues'))).toBeVisible();

    // Fonts are typed by their content: a text file named .woff2 is refused, a TrueType signature is added.
    const fontInput = page.getByTestId('brand-font-file');
    await fontInput.setInputFiles({ name: 'evil.woff2', mimeType: 'font/woff2', buffer: Buffer.from('<script>alert(1)</script>                ') });
    await expect(page.getByRole('alert').filter({ hasText: 'Use a WOFF2, WOFF, TTF or OTF font file.' })).toBeVisible();
    await fontInput.setInputFiles({ name: 'Acme-Grotesk.ttf', mimeType: 'font/ttf', buffer: Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(256)]) });
    await expect(page.getByRole('listitem').filter({ hasText: 'Acme Grotesk' })).toBeVisible();
    await expect(page.getByLabel('Headings')).toContainText('Acme Grotesk');
    await page.screenshot({ path: test.info().outputPath('brand-kit.png'), fullPage: true });

    // Version history: three edits a minute apart, then restore version 1.
    let rev = s.scenesRev;
    for (const text of ['Version two', 'Version three', 'Version four']) {
      const saved = await api(page, 'PUT', `/api/setups/${s.id}`, { scenes: scenesWith(text), scenesRev: rev });
      expect(saved.status).toBe(200);
      rev = (saved.json.setup as { scenesRev: number }).scenesRev;
      await expect.poll(() => mongo(`print(db.docversions.countDocuments({docId:ObjectId("${s.id}")}))`)).not.toBe('0');
      mongo(`db.docversions.updateMany({docId:ObjectId("${s.id}")},{$set:{updatedAt:new Date(Date.now()-120000)}})`);
    }
    await page.goto(`/dashboard/setups?setup=${s.id}&mode=history`);
    const history = page.getByTestId('version-history');
    const rows = history.getByTestId('version-row');
    await expect(rows).toHaveCount(4);
    await expect(rows.first().getByTestId('version-summary')).toHaveText('1 scene changed, Lower third text');
    await expect(history.locator('[data-seq="1"]')).toContainText('Original');
    await history.locator('[data-seq="1"]').getByRole('button', { name: /Original/ }).click();
    await history.locator('[data-seq="1"]').getByTestId('version-restore').click();
    await history.getByTestId('version-restore-yes').click();
    await expect(rows).toHaveCount(5);
    await expect(rows.first()).toContainText('Restored from Version 1');
    await expect(rows.first()).toContainText('Now');
    await expect(rows.first().getByTestId('version-summary')).toHaveText('1 scene changed, Lower third text');
    const now = await api(page, 'GET', '/api/setups');
    const back = (now.json.setups as Array<{ id: string; scenes: Array<{ layers: Array<{ props: { text?: string } }> }> }>).find((x) => x.id === s.id);
    expect(back?.scenes[0].layers[0].props.text).toBe('Version one');
    await page.screenshot({ path: test.info().outputPath('setup-history.png'), fullPage: true });

    // A clip's caption preview takes the kit's accent.
    const { recId } = await seedClip(page);
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    const row = page.getByRole('listitem').filter({ hasText: 'A branded moment' });
    await row.getByRole('button', { name: 'Preview' }).click();
    const review = row.getByTestId('clip-review');
    await expect.poll(() => review.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1280);
    await review.getByTestId('clip-captions').getByRole('group', { name: 'Captions' }).getByRole('button', { name: 'Bold pop' }).click();
    await review.getByTestId('clip-shapes').getByRole('button', { name: '9:16', exact: true }).click();
    const overlay = review.getByTestId('clip-captions-overlay');
    await review.getByRole('button', { name: 'Play the clip' }).click();
    await expect(overlay).not.toHaveAttribute('data-cue', '-1', { timeout: 5_000 });
    const lit = await overlay.locator(`[data-word="${await overlay.getAttribute('data-active')}"]`).evaluate((el) => getComputedStyle(el).color);
    expect(lit).toBe('rgb(36, 87, 255)');
    await review.getByRole('button', { name: 'Pause' }).click();

    // The webinar page draws in the kit without picking it.
    const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const session = await api(page, 'POST', '/api/sessions', { name: `E2E branded webinar ${stamp}`, date: `${day}T00:00:00.000Z`, startTime: '15:00', endTime: '16:00', timezone: 'UTC' });
    ids.session = String((session.json.session as { id?: string; _id?: string }).id ?? (session.json.session as { _id?: string })._id);
    const w = await api(page, 'PUT', `/api/webinars/session/${ids.session}`, {});
    const publicId = String((w.json.webinar as { publicId: string }).publicId);
    const pub = await api(page, 'GET', `/api/webinars/public/${publicId}`);
    expect((pub.json.page as { brand?: { accent: string } } | undefined)?.brand?.accent ?? (pub.json.brand as { accent: string }).accent).toBe(ACCENT);
    await page.goto(`/register/${publicId}`);
    await expect(page.getByRole('img', { name: `E2E kit ${stamp}` })).toBeVisible();
    const accentVar = await page.locator('[style*="--ev-accent"]').first().evaluate((el) => getComputedStyle(el).getPropertyValue('--ev-accent').trim());
    expect(accentVar.toUpperCase()).toBe(ACCENT);
    await page.screenshot({ path: test.info().outputPath('webinar-branded.png'), fullPage: true });
  } finally {
    await page.goto('/dashboard');
    await cleanUp(page, ids);
  }
});
