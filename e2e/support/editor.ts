import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { E2E, mongo } from './helpers';
import { displayUnturn } from '../../frontend/lib/edit/pictureDisplay';
import type { TurnKind, TurnPoints } from '../../frontend/lib/edit/videoTurn';

/** Shared by the editor's layout and overlay specs: the test take, the edits API and the page's own probes. */

export const API = process.env.E2E_API_URL ?? 'https://localhost:8000';

/** The newest ready take of the test account with two people, each with a mic, on camera (2 cameras) or sound only (0), lasting min to 60 s. */
function findTwoPersonTake(cameras: 0 | 2, minSeconds: number): string {
  return mongo(`
    const u=db.users.findOne({email:"${E2E.email}"})._id;
    const ps=db.projects.find({userId:u}).toArray().map(p=>p._id);
    let hit="";
    db.recordings.find({projectId:{$in:ps},deletedAt:null,status:"ready",duration:{$gte:${minSeconds},$lte:60}}).sort({createdAt:-1}).limit(120).forEach(r=>{
      if (hit) return;
      const ts=db.tracks.find({recordingId:r._id}).toArray();
      if (ts.some(t=>t.status!=="ready")) return;
      const who=[...new Set(ts.map(t=>String(t.participantId)))];
      const cams=ts.filter(t=>t.type==="video"&&t.sourceType!=="screen").length;
      const mics=new Set(ts.filter(t=>t.type==="audio").map(t=>String(t.participantId))).size;
      if (who.length===2 && mics===2 && cams===${cameras}) hit=r._id.toString();
    });
    print(hit)`);
}

/** Two people, both on camera, 17 to 60 s (the overlay spec places 13 sources a second apart; the lossless take is shorter). */
export const findVideoTake = (): string => findTwoPersonTake(2, 17);

/** Two people, sound only (audio-only.spec makes one), 10 to 60 s. */
export const findAudioTake = (): string => findTwoPersonTake(0, 10);

export interface StoredLayer { id: string; type: string; name: string; x: number; y: number; w: number; h: number; rotation: number; crop: { t: number; r: number; b: number; l: number }; volume?: number; props: Record<string, string | number | boolean> }
export interface StoredDoc {
  format: string; clips: Array<{ id: string; start: number; end: number }>;
  layouts: Array<{ id: string; at: number; kind: string; focus?: string }>;
  overlays: Array<{ id: string; start: number; end: number; layer: StoredLayer }>;
}
type Reply = { status: number; body: { edit?: { id: string; rev: number; name: string; doc: StoredDoc }; edits?: Array<{ id: string; name: string }>; url?: string } | null };

export const api = (page: Page, method: string, path: string, body?: unknown): Promise<Reply> => page.evaluate(async ([m, p, b, base]) => {
  const r = await fetch(`${base}${p}`, { method: m as string, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [method, path, body, API] as const);

export async function removeEditsNamed(page: Page, takeId: string, name: string): Promise<void> {
  const list = await api(page, 'GET', `/api/edits?recordingId=${takeId}`);
  for (const e of list.body?.edits ?? []) if (e.name.startsWith(name)) await api(page, 'DELETE', `/api/edits/${e.id}`);
}

export const storedDoc = async (page: Page, id: string): Promise<StoredDoc> => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc;
export const saved = (page: Page) => expect(page.locator('[data-testid="edit-save"][data-save="saved"]')).toBeVisible();
export const editorUp = async (page: Page) => { await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible({ timeout: 120_000 }); await expect(page.getByTestId('edit-clip').first()).toBeVisible(); };
export const seek = (page: Page, t: number) => page.evaluate((at) => (window as unknown as { __cuePlayer: { seek(t: number): void } }).__cuePlayer.seek(at), t);
export const playhead = (page: Page) => page.evaluate(() => (window as unknown as { __cuePlayer: { time: number } }).__cuePlayer.time);
export const undo = (page: Page) => page.keyboard.press('ControlOrMeta+z');
export const redo = (page: Page) => page.keyboard.press('Shift+ControlOrMeta+z');

export interface Box { x: number; y: number; w: number; h: number }
/** Boxes of the elements matching `selector`, in percent of the preview canvas. */
export const onCanvas = (page: Page, selector: string): Promise<Box[]> => page.evaluate((sel) => {
  const c = document.querySelector('[data-canvas]')!.getBoundingClientRect();
  return Array.from(document.querySelectorAll(sel)).map((el) => { const r = el.getBoundingClientRect(); const shown = getComputedStyle(el).visibility !== 'hidden' && r.width > 1; return shown ? { x: ((r.left - c.left) / c.width) * 100, y: ((r.top - c.top) / c.height) * 100, w: (r.width / c.width) * 100, h: (r.height / c.height) * 100 } : { x: 0, y: 0, w: 0, h: 0 }; });
}, selector);

/** Pixels of the timeline: the screen x of an EDITED second, from the clips drawn. */
export async function timeToX(page: Page): Promise<{ x: (sec: number) => number; pps: number; top: number }> {
  const boxes = await page.getByTestId('edit-clip').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; }));
  const total = await page.evaluate(() => (window as unknown as { __cuePlayer: { length: number } }).__cuePlayer.length);
  const left = Math.min(...boxes.map((b) => b.left));
  const pps = (Math.max(...boxes.map((b) => b.right)) - left) / total;
  return { x: (sec) => left + sec * pps, pps, top: boxes[0].top };
}

/** Drags across the clips from one EDITED second to another (selects a range). */
export async function selectRange(page: Page, from: number, to: number): Promise<void> {
  // The rows under the clips can scroll them out of view.
  await page.getByTestId('edit-clip').first().scrollIntoViewIfNeeded();
  const t = await timeToX(page);
  await page.mouse.move(t.x(from), t.top + 50);
  await page.mouse.down();
  await page.mouse.move(t.x((from + to) / 2), t.top + 50, { steps: 4 });
  await page.mouse.move(t.x(to), t.top + 50, { steps: 4 });
  await page.mouse.up();
}

export async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy: number, keys: string[] = []): Promise<void> {
  await page.mouse.move(from.x, from.y);
  for (const k of keys) await page.keyboard.down(k);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
  for (const k of keys) await page.keyboard.up(k);
}

/** Deletes files this run uploaded as scene media (stored paths like /api/setups/assets/<file>) from storage. */
export function removeAssets(urls: string[]): void {
  const keys = urls.map((u) => /^\/api\/setups\/assets\/([\w.-]+)$/.exec(u)?.[1]).filter((k): k is string => Boolean(k)).map((k) => `uploads/setup-assets/${k}`);
  if (keys.length === 0) return;
  // r2Service reads its keys when imported, so .env must load first; tsx hands the module back as `default`.
  const code = `import('dotenv/config').then(() => import('./src/services/r2Service')).then(async (mod) => { const m = mod.deleteObject ? mod : mod.default; for (const k of ${JSON.stringify(keys)}) await m.deleteObject(k); process.exit(0); }).catch(() => process.exit(1));`;
  try { execFileSync('npx', ['tsx', '-e', code], { cwd: path.join(__dirname, '../../backend'), stdio: 'ignore', timeout: 60_000 }); } catch { /* storage not reachable: the files are unreferenced and harmless */ }
}

/**
 * Shown value -> the file's value, through the curve this browser draws a kind of video with, as the editor measured it
 * (frontend lib/edit/videoTurn.ts: on macOS H.264 and VP9 are turned BT.709 to sRGB, VP8 is not; none on Linux). Takes a
 * preview screenshot back to the file's values, like the export's frames. The kind is the first tile's
 * (PictureFrame data-video-kind) unless given.
 */
export async function unturnTable(page: Page, given?: TurnKind): Promise<number[]> {
  const kind = given ?? ((await page.locator('[data-video-kind]').first().getAttribute('data-video-kind')) as TurnKind | null) ?? 'h264';
  const key = kind === 'h264' ? 'video-turn' : `video-turn-${kind}`;
  await expect(page.locator(`html[data-${key}-source]`)).toHaveCount(1, { timeout: 30_000 });
  const points = JSON.parse(await page.evaluate((k) => document.documentElement.getAttribute(`data-${k}`) ?? '[[0,0],[255,255]]', key)) as TurnPoints;
  return Array.from({ length: 256 }, (_, v) => Math.round(displayUnturn(v / 255, points) * 255));
}
