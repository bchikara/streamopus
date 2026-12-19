import { AccessToken } from 'livekit-server-sdk';
import { expect, type Locator, type Page } from '@playwright/test';
import { API, removeAssets } from './editor';
import { E2E, mongo } from './helpers';

/** Shared by the scene source specs: throwaway setups by API, the scene editor's controls, and a stream-renderer token. */

export interface SLayer { id: string; type: string; name: string; x: number; y: number; w: number; h: number; rotation: number; visible: boolean; locked: boolean; muted: boolean; volume: number; crop: { t: number; r: number; b: number; l: number }; props: Record<string, string | number | boolean> }
export interface SScene { id: string; name: string; layers: SLayer[] }

const tokenOf = (page: Page) => page.evaluate(() => localStorage.getItem('token'));
const auth = async (page: Page) => { const t = await tokenOf(page); return t ? { Authorization: `Bearer ${t}` } : {}; };

/** A setup made for one test (name starts with E2E so a crash leaves it recognisable). */
export async function makeSetup(page: Page, name: string, scenes: Array<{ id: string; name: string; layers: unknown[] }>): Promise<string> {
  const r = await page.request.post(`${API}/api/setups`, { headers: await auth(page), data: { name, scenes } });
  expect(r.status(), await r.text()).toBe(201);
  return ((await r.json()) as { setup: { id: string } }).setup.id;
}

/** Uploads a file as the editor does; answers the status and body. */
export async function uploadFile(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, path = '/api/setups/assets', want?: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await page.request.post(`${API}${path}`, { headers: await auth(page), multipart: { ...(want ? { want } : {}), file }, timeout: 300_000 });
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  for (const u of [body.url, ...(Array.isArray(body.urls) ? body.urls : [])]) if (typeof u === 'string') uploaded.add(u);
  return { status: r.status(), body };
}

export const scenesOf = (setupId: string): SScene[] => JSON.parse(mongo(`print(JSON.stringify(db.setups.findOne({_id:ObjectId("${setupId}")}).scenes))`)) as SScene[];
export const layersOf = (setupId: string, sceneId: string): SLayer[] => scenesOf(setupId).find((s) => s.id === sceneId)?.layers ?? [];

/** Files uploaded by API in this run, removed from storage with the setups. */
const uploaded = new Set<string>();

/** Deletes every setup this test account made since `since`, and every scene file they or this run uploaded. */
export function dropSetups(since: number): void {
  const json = mongo(`const u=db.users.findOne({email:"${E2E.email}"}); print(JSON.stringify(db.setups.find({userId:u._id,createdAt:{$gt:new Date(${since})}}).toArray().map(s=>s.scenes)))`);
  const files = new Set([...uploaded, ...(json.match(/\/api\/setups\/assets\/[\w.-]+/g) ?? [])]);
  mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.setups.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
  removeAssets([...files]);
  uploaded.clear();
}

export async function openEditor(page: Page, setupId: string): Promise<void> {
  // Files uploaded through the editor (including ones later replaced) are removed with the setup.
  page.on('response', (r) => {
    if (r.request().method() !== 'POST' || !/\/api\/setups\/assets(\/slides)?$/.test(r.url())) return;
    void r.json().then((b: { url?: unknown; urls?: unknown }) => { for (const u of [b.url, ...(Array.isArray(b.urls) ? b.urls : [])]) if (typeof u === 'string') uploaded.add(u); }).catch(() => undefined);
  });
  await page.goto(`/dashboard/setups/${setupId}/scenes`);
  await expect(page.getByRole('region', { name: 'Sources' })).toBeVisible({ timeout: 120_000 });
}

/** Add source dialog: picks the tile by its exact label and adds it. */
export async function addSource(page: Page, label: string, name?: string): Promise<void> {
  await page.getByRole('banner').getByRole('button', { name: 'Add source', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a source' });
  await expect(dialog).toBeVisible();
  await dialog.locator('button[aria-pressed]', { has: page.getByText(label, { exact: true }) }).first().click();
  if (name) await dialog.getByPlaceholder(label).fill(name);
  await dialog.getByRole('button', { name: 'Add source', exact: true }).click();
  await expect(dialog).toBeHidden();
}

export const sources = (page: Page): Locator => page.getByRole('region', { name: 'Sources' });
export const props = (page: Page): Locator => page.getByRole('complementary', { name: 'Properties' });

/** Selects a source in the Sources dock by its name. */
export async function pick(page: Page, name: string): Promise<void> {
  await sources(page).getByRole('button', { name, exact: true }).first().click();
  await expect(props(page).getByRole('textbox', { name: 'Source name' })).toHaveValue(name);
}

/** The editor saves on its own; waits until it says Saved. */
export async function saved(page: Page): Promise<void> {
  await expect(page.getByRole('banner').getByRole('status')).toHaveText(/Saved/, { timeout: 30_000 });
}

/** A token like the stream renderer's: joins the session's room hidden, subscribe only. */
export async function rendererToken(room: string): Promise<string> {
  const t = new AccessToken(process.env.LIVEKIT_API_KEY ?? 'devkey', process.env.LIVEKIT_API_SECRET ?? 'secret', { identity: `e2e-renderer-${Date.now()}`, ttl: 600 });
  t.addGrant({ roomJoin: true, room, canSubscribe: true, canPublish: false, canPublishData: false, hidden: true });
  return t.toJwt();
}

/** Media element state on a page: playing, muted, volume, position. */
export const mediaState = (scope: Locator) => scope.evaluate((root) => Array.from(root.querySelectorAll('audio[src], video[src]')).map((m) => {
  const el = m as HTMLMediaElement;
  return { tag: el.tagName.toLowerCase(), src: el.getAttribute('src') ?? '', paused: el.paused, muted: el.muted, volume: el.volume, time: el.currentTime, loop: el.loop };
}));
