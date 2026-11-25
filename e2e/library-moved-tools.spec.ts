import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * The tools that lived only on the old show page, now on the Library session
 * page: the transcript, translation, AI voice (its calm "not set up" state),
 * and adding recordings into the session's show; and the old addresses
 * (/dashboard/projects/<id>, /editor/<id>) landing on the matching pages
 * (mapping: frontend/lib/nav/oldRoutes.ts). The transcript is written straight
 * to the database and the speech services are answered in the browser, so
 * none needs to run. Every test removes what it made.
 */

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;

async function api(page: Page, method: string, url: string) {
  return page.evaluate(async ({ method, url }) => {
    const r = await fetch(`${location.protocol}//${location.hostname}:8000${url}`, { method, credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    return r.json();
  }, { method, url });
}

/** A show with one take and a transcript (optionally with a Spanish translation). Returns [showId, recordingId]. */
function seed(name: string, withSpanish: boolean): [string, string] {
  const out = mongo(`
    const u=${user()};
    const p=db.projects.insertOne({userId:u,name:"${name}",description:"",recordings:[],edits:[],exports:[],createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const r=db.recordings.insertOne({projectId:p,name:"Moved tools take",status:"ready",duration:6,tracks:[],transcriptStatus:"completed",createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const w=(s,e,t)=>({start:s,end:e,text:t,speaker:"Maya"});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:6,generatedAt:new Date(),fullText:"Welcome to the show.",
      translations:${withSpanish ? '[{language:"es",fullText:"Bienvenidos al programa.",translatedAt:new Date()}]' : '[]'},
      words:[w(0.2,0.6,"Welcome"),w(0.7,1.0,"to"),w(1.1,1.5,"the"),w(1.6,2.0,"show.")]});
    print(p.toString()+" "+r.toString())`);
  const [showId, recId] = out.split(' ');
  return [showId, recId];
}

function unseed(showId: string, recId: string) {
  mongo(`db.transcripts.deleteMany({recordingId:ObjectId("${recId}")}); db.recordings.deleteOne({_id:ObjectId("${recId}")}); db.projects.deleteOne({_id:ObjectId("${showId}")})`);
}

test('transcript and translation live on the session page', async ({ page }) => {
  await signIn(page);
  const [showId, recId] = seed('E2E moved tools translate', false);
  try {
    // Translation answered here: the service may not run where the tests do.
    await page.route(`**/api/recordings/${recId}/transcript`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), canTranslate: true } });
    });
    await page.route(`**/api/recordings/${recId}/transcript/translations`, (route) => route.fulfill({ json: { success: true, translation: { language: 'fr', text: 'Bienvenue dans l’émission.' } } }));
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    const panel = page.getByRole('region', { name: 'Transcript' });
    await expect(panel.getByText('Welcome to the show.')).toBeVisible();
    await panel.getByLabel('Translate to').selectOption('fr');
    await expect(panel.getByText('Bienvenue dans l’émission.')).toBeVisible();
    await expect(panel.getByLabel('Language')).toHaveValue('fr');
  } finally {
    unseed(showId, recId);
  }
});

test('translation and AI voice say calmly when they are not set up', async ({ page }) => {
  await signIn(page);
  const [showId, recId] = seed('E2E moved tools voice', true);
  try {
    await page.route(`**/api/recordings/${recId}/transcript`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), canTranslate: false } });
    });
    await page.route('**/api/voices', (route) => route.fulfill({ json: { success: true, voices: [{ id: 'jenny', name: 'Jenny', gender: 'female', description: 'Clear' }], available: false } }));
    await page.goto(`/dashboard/library/rec-${recId}?tab=transcript`);
    const panel = page.getByRole('region', { name: 'Transcript' });
    await expect(panel.getByTestId('translate-unavailable')).toBeVisible();
    await panel.getByLabel('Language').selectOption('es');
    await expect(panel.getByText('Bienvenidos al programa.')).toBeVisible();
    const dub = panel.getByTestId('take-dub');
    await expect(dub.getByTestId('dub-unavailable')).toHaveText(/not set up on this server/);
    await expect(dub.getByRole('button', { name: /Make the Spanish voice/ })).toHaveCount(0);
    // Calm grey, not a red alert.
    await expect(dub.getByRole('alert')).toHaveCount(0);
  } finally {
    unseed(showId, recId);
  }
});

test('add a recording into this show from the session page', async ({ page }) => {
  await signIn(page);
  const [showId, recId] = seed('E2E moved tools upload', false);
  try {
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('button', { name: 'Add recordings' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add recordings' });
    await expect(sheet.getByRole('combobox').first()).toHaveValue(showId);
    await sheet.locator('input[type=file]').setInputFiles(path.join(__dirname, 'fixtures/short-clip.mp4'));
    await sheet.getByRole('button', { name: /Add 1 file/ }).click();
    await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });
    await expect.poll(() => mongo(`print(db.recordings.countDocuments({projectId:ObjectId("${showId}")}))`)).toBe('2');
  } finally {
    // Through the API so the added file's storage is removed too.
    await api(page, 'DELETE', `/api/projects/${showId}`);
    unseed(showId, recId);
  }
});

test('old show and editor addresses land on the matching Library pages', async ({ page }) => {
  await signIn(page);
  const [showId, recId] = seed('E2E moved tools redirects', false);
  try {
    await page.goto(`/dashboard/projects/${showId}`);
    await page.waitForURL(new RegExp(`/dashboard/library\\?show=${showId}$`));

    await page.goto(`/dashboard/projects/${showId}?recording=${recId}&tab=translate`);
    await page.waitForURL(new RegExp(`/dashboard/library/rec-${recId}\\?tab=transcript$`));
    await expect(page.getByRole('tab', { name: 'Transcript' })).toHaveAttribute('aria-selected', 'true');

    await page.goto(`/dashboard/projects/${showId}?tab=upload`);
    await page.waitForURL(new RegExp(`/dashboard/library\\?show=${showId}&add=1$`));
    await expect(page.getByRole('dialog', { name: 'Add recordings' })).toBeVisible();

    // A take with no edits opens on its Library page, where Edit makes one.
    await page.goto(`/editor/${recId}`);
    await page.waitForURL(new RegExp(`/dashboard/library/rec-${recId}$`));
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  } finally {
    unseed(showId, recId);
  }
});
