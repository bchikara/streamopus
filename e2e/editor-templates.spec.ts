import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, findVideoTake, removeEditsNamed, saved, storedDoc, undo } from './support/editor';

/**
 * Edit templates (lib/edit/templates.ts, templateApply.ts, templateBuiltins.ts,
 * components/tape/edit/templates/, /api/edit-templates) on the test account's two-person take.
 * 1. Dress an edit (captions, a lower third with a typed name, an end card, a transition default,
 *    loudness), save its look from the Templates tab, and check what the server stored holds no
 *    content (no clips, no typed name, no person id).
 * 2. A second, shorter edit with its own cut and its own text layer: apply the template from the
 *    panel (the preview lists the parts), check one Undo takes it all back and Redo puts it back,
 *    and that the person's cut and text survive.
 * 3. A built-in (Vertical short) applied: canvas 9:16, captions on.
 * 4. Library: "New edit from a template" makes an edit that opens with the template applied once.
 * 5. Ownership: another id 404s; rename, take a part out, delete.
 * Everything named E2E templates is removed at the end.
 */

const NAME = 'E2E templates';
const TPL = 'E2E show look';
type Raw = Record<string, unknown>;
type Doc = Raw & { clips: Array<{ start: number; end: number }>; overlays: Array<{ id: string; start: number; end: number; layer: { type: string; props: Raw } }>; captions: Raw; format: string; audio: Raw };

async function cleanTemplates(page: Page): Promise<void> {
  const list = (await api(page, 'GET', '/api/edit-templates')).body as unknown as { templates?: Array<{ id: string; name: string }> };
  for (const t of list.templates ?? []) if (t.name.startsWith('E2E') || t.name.startsWith('Vertical short (mine)')) await api(page, 'DELETE', `/api/edit-templates/${t.id}`);
}

const templatesTab = (page: Page) => page.getByRole('tab', { name: 'Templates' }).click();

async function makeEdit(page: Page, takeId: string, name: string, doc: (d: Doc, total: number) => Doc): Promise<string> {
  const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  const got = (await api(page, 'GET', `/api/edits/${id}`)).body as unknown as { edit: { rev: number; doc: Doc }; source: { duration: number } };
  const total = Math.min(22, Math.floor(got.source.duration * 10) / 10);
  expect((await api(page, 'PUT', `/api/edits/${id}`, { doc: doc(got.edit.doc, total), rev: got.edit.rev })).status).toBe(200);
  return id;
}

const textLayer = (id: string, text: string) => ({ id, type: 'text', name: 'Mine', x: 10, y: 10, w: 30, h: 10, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { text, size: 3, color: '#ffffff', font: '' } });

test('templates: save a look, apply with one undo, built-in, new edit from a template, ownership', async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page);
  const takeId = findVideoTake();
  test.skip(!takeId, 'the test account has no two-person video take (run recording.spec.ts first)');
  await removeEditsNamed(page, takeId, NAME);
  await cleanTemplates(page);
  try {
    // ---- 1. a dressed edit, its look saved from the panel
    const source = await makeEdit(page, takeId, `${NAME} source`, (d, total) => ({ ...d, clips: [{ id: 'a', start: 0, end: total }], captions: { ...d.captions, on: true, style: 'bold' }, audio: { loudness: '-14' }, transitionDefault: { kind: 'black', dur: 0.4 } }));
    await page.goto(`/dashboard/edit/${source}`);
    await editorUp(page);
    await page.getByRole('tab', { name: 'Titles' }).click();
    // The person's name: the button's second part (after the initial, before Host/Guest).
    const person = (await page.getByTestId('title-person').first().locator('span').nth(1).innerText()).trim();
    expect(person.length).toBeGreaterThan(0);
    await page.getByTestId('title-person').first().click();
    await page.getByRole('tab', { name: 'Titles' }).click();
    await page.locator('[data-testid="title-template"][data-look="end"]').click();
    await saved(page);
    await templatesTab(page);
    await page.getByTestId('template-save-open').click();
    await page.getByTestId('template-name').fill(TPL);
    await expect(page.locator('[data-testid="template-save-part"][data-part="titles"]')).toBeChecked();
    await page.getByTestId('template-save').click();
    await expect(page.locator('[data-testid="template-card"]').filter({ hasText: TPL })).toBeVisible();
    const stored = ((await api(page, 'GET', `/api/edit-templates?editId=${source}`)).body as unknown as { templates: Array<{ id: string; name: string; look: Raw; showOnly: boolean }> }).templates.find((t) => t.name === TPL)!;
    const json = JSON.stringify(stored.look);
    expect(stored.showOnly).toBe(true);
    expect(json).not.toContain('"clips"');
    expect(json).not.toContain(person);
    expect(json).not.toMatch(/[0-9a-f]{24}/);
    expect((stored.look.captions as Raw).style).toBe('bold');

    // ---- 2. applied to a shorter edit with the person's own cut and text
    const target = await makeEdit(page, takeId, `${NAME} target`, (d) => ({ ...d, clips: [{ id: 'x', start: 0, end: 6 }, { id: 'y', start: 9, end: 15 }], overlays: [{ id: 'mine', start: 1, end: 4, layer: textLayer('mine', 'Keep me') }] }));
    await page.goto(`/dashboard/edit/${target}`);
    await editorUp(page);
    await templatesTab(page);
    await page.locator('[data-testid="template-card"]').filter({ hasText: TPL }).click();
    await expect(page.getByTestId('template-preview')).toBeVisible();
    await expect(page.locator('[data-testid="template-change"][data-part="captions"]')).toBeVisible();
    await expect(page.locator('[data-testid="template-change"][data-part="titles"]')).toBeVisible();
    await page.getByTestId('template-apply').click();
    await expect(page.getByTestId('template-applied')).toBeVisible();
    await saved(page);
    let doc = (await storedDoc(page, target)) as unknown as Doc;
    expect(doc.clips.map((c) => [c.start, c.end])).toEqual([[0, 6], [9, 15]]);
    expect(doc.overlays.find((o) => o.id === 'mine')?.layer.props.text).toBe('Keep me');
    expect(doc.captions.on).toBe(true);
    expect(doc.audio.loudness).toBe('-14');
    const endCard = doc.overlays.find((o) => o.layer.props.look === 'end');
    expect(endCard?.end).toBeCloseTo(15, 1);
    // One Undo takes the whole template back; Redo puts it back.
    await page.locator('[data-canvas]').first().click();
    await undo(page);
    await saved(page);
    doc = (await storedDoc(page, target)) as unknown as Doc;
    expect(doc.captions.on).not.toBe(true);
    expect(doc.overlays.map((o) => o.id)).toEqual(['mine']);
    await page.keyboard.press('Shift+ControlOrMeta+z');
    await saved(page);
    expect(((await storedDoc(page, target)) as unknown as Doc).captions.on).toBe(true);

    // ---- 3. a built-in (back from the applied template's page to the gallery first)
    await templatesTab(page);
    if (await page.getByTestId('template-preview').count()) await page.getByTestId('template-preview').getByRole('button', { name: 'Templates', exact: true }).click();
    await page.locator('[data-testid="template-card"][data-template="builtin:short"]').click();
    await page.getByTestId('template-apply').click();
    await saved(page);
    doc = (await storedDoc(page, target)) as unknown as Doc;
    expect(doc.format).toBe('portrait');
    expect(doc.captions.style).toBe('shorts');
    expect(doc.exportPreset).toBe('vertical');
    await page.getByTestId('export-open').click();
    await expect(page.locator('[data-preset="vertical"]')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');

    // ---- 4. Library: a new edit from a template opens with it applied once
    await page.goto(`/dashboard/library/rec-${takeId}`);
    await page.getByTestId('new-edit-from-template').click();
    await page.locator('[data-testid="new-edit-template"]').filter({ hasText: TPL }).click();
    await page.waitForURL(/\/dashboard\/edit\/[0-9a-f]{24}/);
    await editorUp(page);
    await expect(page.getByTestId('template-preview')).toHaveCount(0);
    await expect(page.getByTestId('templates-panel')).toBeVisible();
    await saved(page);
    expect(page.url()).not.toContain('template=');
    const fresh = page.url().match(/edit\/([0-9a-f]{24})/)![1];
    expect(((await storedDoc(page, fresh)) as unknown as Doc).captions.on).toBe(true);
    await api(page, 'PUT', `/api/edits/${fresh}`, { name: `${NAME} from library`, rev: ((await api(page, 'GET', `/api/edits/${fresh}`)).body as unknown as { edit: { rev: number } }).edit.rev });

    // ---- 5. ownership and changes
    expect((await api(page, 'PATCH', '/api/edit-templates/0123456789abcdef01234567', { name: 'x' })).status).toBe(404);
    expect((await api(page, 'DELETE', '/api/edit-templates/0123456789abcdef01234567')).status).toBe(404);
    expect((await api(page, 'POST', '/api/edit-templates', { name: 'E2E empty', look: { clips: [{ start: 0, end: 1 }] } })).status).toBe(400);
    const renamed = await api(page, 'PATCH', `/api/edit-templates/${stored.id}`, { name: 'E2E renamed', look: { ...stored.look, captions: undefined } });
    expect(renamed.status).toBe(200);
    expect(((renamed.body as unknown as { template: { look: Raw } }).template.look.captions)).toBeUndefined();
    expect((await api(page, 'DELETE', `/api/edit-templates/${stored.id}`)).status).toBe(200);
    expect(errors, errors.join(' | ')).toEqual([]);
  } finally {
    await cleanTemplates(page);
    // The edit made from the Library is renamed into NAME right after it opens, so this removes it too.
    await removeEditsNamed(page, takeId, NAME);
  }
});
