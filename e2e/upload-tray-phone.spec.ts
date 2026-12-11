import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Locator, type Page, type Route } from './support/test';
import { E2E, mongo, signIn, API_URL } from './support/helpers';

/**
 * On a phone (390 x 844) the upload tray in the bottom corner must never cover
 * a dialog's buttons: while a dialog or sheet is open it shrinks to a small
 * pill under the dialog layer (components/tape/uploadTray/UploadTray.tsx,
 * lib/a11y/useModalOpen.ts), and otherwise it is a folded bar the page ends
 * above (Today's "Review 2 moments" was under the open tray before). Checked with an upload held in progress: the
 * Add recordings Done button and the review sheet's Keep are in view, on top
 * at their centre, and take a click.
 *
 * One 6 second file is added for real (the show and its two suggested clips,
 * written straight to the database, feed the review sheet); a second file is
 * held mid-upload by stalling its requests to the upload API. Everything it
 * makes is removed at the end.
 */

test.use({ viewport: { width: 390, height: 844 } });

const SHOW = 'E2E upload tray phone show';
const FILE = path.join(os.tmpdir(), 'e2e-upload-tray.mp4');

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);

async function cleanUp(page: Page) {
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) {
    const recs = mongo(`print(db.recordings.find({projectId:ObjectId("${id}")}).toArray().map(r=>'ObjectId("'+r._id+'")').join(","))`);
    await page.evaluate(async ({ url }) => {
      await fetch(url, { method: 'DELETE', credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    }, { url: `${API_URL}/api/projects/${id}` });
    if (recs) mongo(`db.clips.deleteMany({recordingId:{$in:[${recs}]}}); db.transcripts.deleteMany({recordingId:{$in:[${recs}]}})`);
  }
}

/** Adds FILE through the Library's Add recordings dialog. `show` is the new show's name, or null for the one already picked. */
async function addFile(page: Page, show: string | null): Promise<Locator> {
  await page.getByRole('button', { name: 'Add recordings' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  if (show) {
    await sheet.getByRole('combobox').first().selectOption('__new__');
    await sheet.getByLabel('Name of the new show').fill(show);
  }
  await sheet.locator('input[type=file]').setInputFiles(FILE);
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  return sheet;
}

/** In view, and the element itself is what a tap at its centre lands on (nothing floating over it). */
async function expectReachable(button: Locator) {
  await button.scrollIntoViewIfNeeded();
  await expect(button).toBeInViewport({ ratio: 1 });
  const onTop = await button.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return hit !== null && el.contains(hit);
  });
  expect(onTop).toBe(true);
  await button.click({ trial: true, timeout: 5_000 });
}

/** Holds every request to the upload API, so the next file stays "uploading". */
async function holdUploads(page: Page): Promise<Route[]> {
  const held: Route[] = [];
  await page.route((u) => u.href.startsWith(`${API_URL}/api/upload`), (route) => { held.push(route); });
  return held;
}

test('the upload tray steps aside for dialog buttons on a phone', async ({ page }) => {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', FILE]);
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  let held: Route[] = [];
  try {
    // A real take first, for the review sheet's moments.
    const first = await addFile(page, SHOW);
    await first.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });
    const recId = mongo(`print(db.recordings.findOne({projectId:ObjectId("${showId()}")})._id.toString())`);
    mongo(`const r=ObjectId("${recId}"); const p=ObjectId("${showId()}"); const u=${user()};
      const mk=(s,e,title)=>db.clips.insertOne({recordingId:r,projectId:p,userId:u,startSec:s,endSec:e,transcript:title,title,score:80,
        signals:{paceRatio:1,hookCount:0,questionCount:0,meanConfidence:0.9,durationSec:e-s},status:"suggested",detectorVersion:"e2e-upload-tray",createdAt:new Date(),updatedAt:new Date()});
      mk(0.5,3,"First moment"); mk(3,5.5,"Second moment");`);

    // A second file held mid-upload: the tray shows it.
    held = await holdUploads(page);
    const second = await addFile(page, null);
    const tray = page.getByTestId('upload-tray');
    await expect(tray).toBeVisible();
    // The dialog is open, so the tray is the small pill under it.
    await expect(tray).toHaveAttribute('data-compact', '');
    await second.getByRole('button', { name: 'Close' }).click();
    await expect(tray).not.toHaveAttribute('data-compact', '');
    // On a phone it starts folded to its summary bar, and the page ends above it.
    await expect(tray).toHaveAttribute('data-upload-tray', 'bar');
    await expect(tray).toContainText('Uploading 1 file');

    // Add recordings again, with the upload still going: Done is clear of the tray and closes it.
    await page.getByRole('button', { name: 'Add recordings' }).first().click();
    const sheet = page.getByRole('dialog', { name: 'Add recordings' });
    await sheet.getByRole('radio', { name: 'Cloud or link' }).click();
    const done = sheet.getByRole('button', { name: 'Done' });
    await expectReachable(done);
    await done.click();
    await expect(sheet).toBeHidden();
    await expect(tray).toContainText('Uploading 1 file');

    // The review sheet on Today (moved to in the app, so the upload keeps going): Keep is clear of the tray.
    await page.getByRole('navigation', { name: 'Studio' }).getByRole('link', { name: 'Today' }).click();
    await expect(tray).toContainText('Uploading 1 file');
    await page.locator('div.rounded-\\[18px\\]').filter({ hasText: SHOW }).getByRole('button', { name: /Review 2 moments/ }).click();
    const review = page.getByRole('dialog', { name: `Moments in ${SHOW}` });
    await expectReachable(review.getByRole('button', { name: 'Keep' }).first());
  } finally {
    for (const r of held) await r.abort().catch(() => {});
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await cleanUp(page);
  }
});
