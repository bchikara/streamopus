import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn, API_URL } from './support/helpers';

/**
 * "All my edits" in the Library (Sessions | Edits): every edit across shows
 * with its show, take and export status; search, the export filter, sort;
 * rename, duplicate, export-again and delete from the row menu; the download
 * link; empty, no-match and load-failed states. Takes and exports are written
 * straight to the database (no tracks, no renderer needed); the edits are
 * made through the API so their documents and fingerprints are real. Every
 * test removes what it made.
 */

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const SHOW_A = 'E2E edits show A';
const SHOW_B = 'E2E edits show B';

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body, api }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, { method, url, body, api: API_URL });
}

function dropShows() {
  mongo(`const u=${user()}; db.projects.find({userId:u,name:{$in:["${SHOW_A}","${SHOW_B}"]}}).forEach(p=>{
    db.exports.deleteMany({projectId:p._id}); db.edits.deleteMany({projectId:p._id}); db.recordings.deleteMany({projectId:p._id}); db.projects.deleteOne({_id:p._id}); })`);
}

/** Two shows, one take each, no tracks: an edit of a 30 s take covers all of it. */
function seedTakes(): { takeA: string; takeB: string } {
  const out = mongo(`
    const u=${user()};
    const mk=(name)=>db.projects.insertOne({userId:u,name,description:"",recordings:[],edits:[],exports:[],createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const a=mk("${SHOW_A}"), b=mk("${SHOW_B}");
    const take=(p,name)=>db.recordings.insertOne({projectId:p,name,status:"ready",duration:30,tracks:[],createdAt:new Date(),updatedAt:new Date()}).insertedId;
    print(take(a,"Pilot take").toString()+" "+take(b,"Interview take").toString())`);
  const [takeA, takeB] = out.split(' ');
  return { takeA, takeB };
}

/** Ready (current), ready (made from an earlier version) and rendering exports, as the worker would leave them. */
function seedExports(current: string, outdated: string, rendering: string) {
  mongo(`
    const u=${user()};
    const row=(id,over)=>{ const e=db.edits.findOne({_id:ObjectId(id)});
      db.exports.insertOne(Object.assign({projectId:e.projectId,editId:e._id,recordingId:e.recordingId,userId:u,name:e.name,format:"mp4",kind:"video",resolution:"1080p",
        rev:e.rev,docHash:e.docHash,progress:0,files:[{key:"e2e/none.mp4",name:"x.mp4",sizeBytes:1,contentType:"video/mp4"}],createdAt:new Date(),updatedAt:new Date()},over)); };
    row("${current}",{status:"ready",readyAt:new Date()});
    row("${outdated}",{status:"ready",readyAt:new Date(),docHash:"an-earlier-version"});
    row("${rendering}",{status:"rendering",progress:0.4,activeKey:"e2e-all-edits-${rendering}",files:[]});`);
}

const rows = (page: Page) => page.getByTestId('all-edits-row');
const row = (page: Page, name: string) => rows(page).filter({ has: page.getByRole('link', { name, exact: true }) });

test('every edit across shows, with export status, search, filter and sort', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  dropShows();
  const { takeA, takeB } = seedTakes();
  try {
    const a = await api(page, 'POST', '/api/edits', { recordingId: takeA, name: 'Alpha cut' });
    const b = await api(page, 'POST', '/api/edits', { recordingId: takeA, name: 'beta trailer' });
    const c = await api(page, 'POST', '/api/edits', { recordingId: takeB, name: 'Charlie long' });
    expect(a.success && b.success && c.success).toBe(true);
    seedExports(a.edit.id, b.edit.id, c.edit.id);

    await page.getByTestId('library-tab-edits').click();
    await expect(page).toHaveURL(/tab=edits/);
    await page.getByLabel('Search your edits').fill('E2E edits show');
    await expect(rows(page)).toHaveCount(3);
    await expect(row(page, 'Alpha cut')).toContainText(`${SHOW_A} · Pilot take`);
    await expect(row(page, 'Alpha cut')).toContainText('Exported');
    await expect(row(page, 'beta trailer')).toContainText('Export out of date');
    await expect(row(page, 'Charlie long')).toContainText(/Exporting 40%/);
    await expect(row(page, 'Alpha cut').getByRole('link', { name: /Download the last export of Alpha cut/ })).toHaveAttribute('href', /\/api\/exports\/[a-f\d]{24}\/download\?redirect=1$/);

    // Search finds by take name too.
    await page.getByLabel('Search your edits').fill('Interview take');
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('Charlie long');
    await page.getByLabel('Search your edits').fill('E2E edits show');

    // Filters.
    await page.getByRole('group', { name: 'Exports' }).getByRole('button', { name: 'Out of date' }).click();
    await expect(page).toHaveURL(/has=outdated/);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('beta trailer');
    await page.getByRole('group', { name: 'Exports' }).getByRole('button', { name: 'Not exported' }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('Charlie long');
    await page.getByRole('group', { name: 'Exports' }).getByRole('button', { name: 'Exported', exact: true }).click();
    await expect(rows(page)).toHaveCount(2);
    await page.getByRole('group', { name: 'Exports' }).getByRole('button', { name: 'All' }).click();

    // Show filter from the side list.
    await page.getByRole('navigation', { name: 'Shows' }).getByRole('button', { name: new RegExp(SHOW_B) }).click();
    await expect(rows(page)).toHaveCount(1);
    await page.getByRole('navigation', { name: 'Shows' }).getByRole('button', { name: /All edits/ }).click();

    // Sort by name ignores case: Alpha, beta, Charlie.
    await page.getByLabel('Sort edits').selectOption('name');
    await expect(rows(page).nth(0)).toContainText('Alpha cut');
    await expect(rows(page).nth(1)).toContainText('beta trailer');
    await expect(rows(page).nth(2)).toContainText('Charlie long');

    // Nothing matches: the next step clears the filters.
    await page.getByLabel('Search your edits').fill('no edit is called this');
    await expect(page.getByText('Nothing matches that.')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByLabel('Search your edits')).toHaveValue('');

    // Back lands on the same view.
    await page.getByLabel('Search your edits').fill('Alpha');
    await expect(rows(page)).toHaveCount(1);
    await row(page, 'Alpha cut').getByRole('link', { name: 'Alpha cut', exact: true }).click();
    await page.waitForURL(/\/dashboard\/edit\//);
    await page.goBack();
    await expect(page.getByLabel('Search your edits')).toHaveValue('Alpha');
  } finally {
    dropShows();
  }
});

test('row menu: rename, duplicate, export again and delete', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  dropShows();
  const { takeA } = seedTakes();
  try {
    const a = await api(page, 'POST', '/api/edits', { recordingId: takeA, name: 'Menu edit' });
    const other = await api(page, 'POST', '/api/edits', { recordingId: takeA, name: 'Menu other' });
    seedExports(a.edit.id, other.edit.id, other.edit.id);
    // Audio: the seeded take has no picture, so a video export would be refused before it starts.
    mongo(`db.exports.deleteMany({editId:ObjectId("${other.edit.id}")}); db.exports.updateMany({editId:ObjectId("${a.edit.id}")},{$set:{kind:"audio",format:"mp3"},$unset:{resolution:""}})`);
    await page.goto('/dashboard/library?tab=edits&q=Menu');
    await expect(rows(page)).toHaveCount(2);

    await row(page, 'Menu edit').getByRole('button', { name: 'More for Menu edit' }).click();
    const menu = page.getByRole('menu', { name: 'Actions for Menu edit' });
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(row(page, 'Menu edit').getByRole('button', { name: 'More for Menu edit' })).toBeFocused();

    await row(page, 'Menu edit').getByRole('button', { name: 'More for Menu edit' }).click();
    await menu.getByRole('menuitem', { name: 'Rename' }).click();
    const field = page.getByLabel('New name for Menu edit');
    await field.fill('Menu edit renamed');
    await field.press('Enter');
    await expect.poll(() => mongo(`print(db.edits.countDocuments({_id:ObjectId("${a.edit.id}"),name:"Menu edit renamed"}))`)).toBe('1');
    // Renaming does not make the export out of date.
    await expect(row(page, 'Menu edit renamed')).toContainText('Exported');

    await row(page, 'Menu edit renamed').getByRole('button', { name: 'More for Menu edit renamed' }).click();
    await page.getByRole('menu').getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect(row(page, 'Menu edit renamed copy')).toBeVisible();

    await row(page, 'Menu edit renamed').getByRole('button', { name: 'More for Menu edit renamed' }).click();
    await page.getByRole('menu').getByRole('menuitem', { name: 'Export again' }).click();
    await expect.poll(() => mongo(`print(db.exports.countDocuments({editId:ObjectId("${a.edit.id}")}))`)).toBe('2');
    await expect(row(page, 'Menu edit renamed')).toContainText(/Exporting|Exported/);

    // An edit that has never been exported offers Export (the editor's sheet), not Export again.
    await row(page, 'Menu other').getByRole('button', { name: 'More for Menu other' }).click();
    await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Export again' })).toHaveCount(0);
    await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Export', exact: true })).toHaveAttribute('href', `/dashboard/edit/${other.edit.id}?export=1`);
    await page.keyboard.press('Escape');

    await row(page, 'Menu other').getByRole('button', { name: 'More for Menu other' }).click();
    await page.getByRole('menu').getByRole('menuitem', { name: 'Delete' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Delete Menu other' });
    await expect(confirm.getByRole('button', { name: 'Keep' })).toBeFocused();
    await confirm.getByRole('button', { name: 'Move to Trash' }).click();
    await expect(row(page, 'Menu other')).toHaveCount(0);
    // In the Trash (30 days), not gone: hidden from every list (e2e/trash-export.spec.ts covers restore and purge).
    expect(mongo(`print(db.edits.countDocuments({_id:ObjectId("${other.edit.id}"),deletedAt:null}))`)).toBe('0');
  } finally {
    // Stop the export this test started before its rows go.
    mongo(`db.exports.updateMany({name:/^Menu edit/,status:{$in:["queued","rendering"]}},{$set:{status:"cancelled"},$unset:{activeKey:""}})`);
    dropShows();
  }
});

test('states: loading fails with Try again, and keyboard', async ({ page }) => {
  await signIn(page);
  let fail = true;
  await page.route('**/api/edits/all**', (route) => (fail ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"success":false}' }) : route.continue()));
  await page.goto('/dashboard/library?tab=edits');
  await expect(page.getByText('Couldn’t load your edits.')).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Couldn’t load your edits.')).toBeHidden();
  await expect(page.getByRole('region', { name: 'All my edits' })).toBeVisible();

  await page.keyboard.press('/');
  await expect(page.getByLabel('Search your edits')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByTestId('library-tab-sessions').click();
  await expect(page).not.toHaveURL(/tab=edits/);
});
