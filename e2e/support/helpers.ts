import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

/** The throwaway test account, session and its guest link (STATE.md "How to run and test locally"). */
export const E2E = {
  email: process.env.E2E_EMAIL ?? 'e2e-host@test.local',
  password: process.env.E2E_PASSWORD ?? 'TestPass123',
  sessionId: process.env.E2E_SESSION_ID ?? '6af40471c845a38a4dc6ee15',
  guestLink: process.env.E2E_GUEST_LINK ?? '/join/lB1uvW_OJJRr',
  db: process.env.E2E_MONGO_DB ?? 'opus',
  /** A full connection string (mongodb://host:port/db) for a stack whose Mongo is not on localhost:27017; it wins over db. */
  mongoUri: process.env.E2E_MONGO_URI ?? '',
};

/** The API and LiveKit of the stack under test (a stack on spare ports sets these). */
export const API_URL = process.env.E2E_API_URL ?? 'https://localhost:8000';
export const LIVEKIT_WS = process.env.E2E_LIVEKIT_WS ?? 'ws://localhost:7880';
export const LIVEKIT_HTTP = process.env.LIVEKIT_HTTP_URL ?? LIVEKIT_WS.replace(/^ws(s?):\/\//, 'http$1://');

/** A second real account for producer joins: the producer link needs a signed-in Cue account. */
export const E2E_PRODUCER = {
  email: process.env.E2E_PRODUCER_EMAIL ?? 'e2e-producer@test.local',
  password: 'TestPass123',
  name: 'E2E Producer',
};
/** bcrypt (cost 12) of E2E_PRODUCER.password, so the account can be made without the backend's libraries. */
export const E2E_PRODUCER_HASH = '$2b$12$MkJrpgiOOKbevL2TPoesDuG3sAjR3Fjrz1zXIb.Kd6s04LsTbnWBG';

/** Runs a mongosh expression against the stack's database and returns what it prints. */
/**
 * Linux refuses a single argument over 128 KB (E2BIG); macOS does not. A longer script
 * goes to mongosh as a file, which prints only what it print()s, as long scripts do.
 */
const MAX_EVAL_ARG = 100_000;

export function mongo(expr: string): string {
  const target = E2E.mongoUri || E2E.db;
  if (Buffer.byteLength(expr) <= MAX_EVAL_ARG) return execFileSync('mongosh', [target, '--quiet', '--eval', expr], { encoding: 'utf8' }).trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-mongo-'));
  const file = path.join(dir, 'script.js');
  try {
    fs.writeFileSync(file, expr);
    return execFileSync('mongosh', [target, '--quiet', file], { encoding: 'utf8' }).trim();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * One Redis command from a child node with ioredis (a workspace dependency), so no redis-cli
 * is needed: the CI runners had none, the whiteboard reset failed quietly and the board the
 * previous test left open leaked into the next one.
 */
const REDIS_CALL = [
  "const Redis = require('ioredis');",
  'const [host, port, ...args] = process.argv.slice(1);',
  'const r = new Redis({ host, port: Number(port), lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });',
  'r.connect().then(() => r.call(...args)).then(',
  "  (v) => { process.stdout.write(v == null ? '' : String(v)); r.disconnect(); },",
  '  (e) => { process.stderr.write(String((e && e.message) || e)); r.disconnect(); process.exit(1); });',
].join('\n');

/** Runs one Redis command against the stack's Redis (E2E_REDIS_HOST / E2E_REDIS_PORT when it is elsewhere) and returns its reply. */
export function redisCli(...args: string[]): string {
  const target = [process.env.E2E_REDIS_HOST ?? '127.0.0.1', process.env.E2E_REDIS_PORT ?? '6379'];
  return execFileSync(process.execPath, ['-e', REDIS_CALL, ...target, ...args], { encoding: 'utf8', cwd: path.resolve(__dirname, '../..'), timeout: 15_000 }).trim();
}

/**
 * An added file's transcript starts by itself (backend services/autoTranscript.ts) and, when it
 * finishes, replaces whatever transcript is there. Specs that write their own words wait for that
 * automatic one to finish or be skipped first, or it can land mid-test and wipe them.
 */
export async function autoTranscriptSettled(recordingId: string, timeoutMs = 300_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const state = mongo(`const r=db.recordings.findOne({_id:ObjectId("${recordingId}")},{prep:1,transcriptStatus:1}); print(r ? [(r.prep&&r.prep.transcript)||"", r.transcriptStatus||""].join("|") : "gone|")`);
    const [prep, status] = state.split('|');
    if (prep !== 'waiting' && !['queued', 'processing'].includes(status)) return;
    if (Date.now() > until) throw new Error(`The automatic transcript of ${recordingId} did not finish (${state})`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/**
 * Seconds of the "Made with Cue" end card a video export of the test host gets
 * (backend services/export/endCard.ts): 2 on Free, or on a paid plan that keeps
 * the badge; 0 when a paid host turned it off. Specs that measure an exported
 * video's length or frames add it.
 */
export function endCardSec(): number {
  const shown = mongo(`const u=db.users.findOne({email:"${E2E.email}"}); const g=u&&db.growthprofiles.findOne({userId:u._id}); print(!u||(u.plan||"free")==="free"||!(g&&g.badgeOff)?"1":"0")`);
  return shown === '1' ? 2 : 0;
}

/** Scheduled again (a spec that ends the show leaves it ended), empty stage, nobody on the crew, no take running, no live scene. */
export function resetSession(): void {
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{status:"scheduled",crew:[],stage:[],stageAsk:[],recordingActive:false},$unset:{endedAt:1,activeRecordingId:1,seats:1,live:1,sceneOverlay:1,guestCan:1,mayUnmute:1,show:1,recordingCountdown:1,recordingPausedAt:1,recordingPauses:1,liveSources:1}})`);
}

/** Makes (or refreshes) the test producer account in the test database. Safe to run again. */
export function ensureProducerAccount(): void {
  mongo(`db.users.updateOne({email:"${E2E_PRODUCER.email}"},{$set:{name:"${E2E_PRODUCER.name}",password:"${E2E_PRODUCER_HASH}",provider:"local",emailVerified:true,updatedAt:new Date()},$setOnInsert:{tokenVersion:0,plan:"free",createdAt:new Date()}},{upsert:true})`);
}

/** For guests: the runner would otherwise give every context the host's session. */
export const SIGNED_OUT = { cookies: [], origins: [] };

/** The host is already signed in (global setup); signs in only if that session is gone. */
export async function signIn(page: Page): Promise<void> {
  await page.goto('/dashboard');
  await page.waitForLoadState('domcontentloaded');
  if (!new URL(page.url()).pathname.startsWith('/signin')) return;
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(E2E.email);
  await page.getByPlaceholder('Enter your password').fill(E2E.password);
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
}

/** Host: green room, then the studio. */
export async function hostEntersStudio(page: Page): Promise<void> {
  await signIn(page);
  await page.goto(`/studio/${E2E.sessionId}`);
  await page.getByRole('button', { name: /Enter studio/i }).click({ timeout: 120_000 });
  await expect(page.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });
}

/** Guest: join page, green room (Allow when the browser asks first), then the studio. */
export async function guestJoins(page: Page, name: string, opts: { withoutDevices?: boolean } = {}): Promise<void> {
  await page.goto(E2E.guestLink);
  await page.getByLabel('Your name').fill(name, { timeout: 120_000 });
  await page.getByRole('button', { name: /Join now/i }).click();
  await guestLeavesGreenRoom(page, opts);
}

/**
 * Producer: the producer link asks a signed-out visitor to sign in, sign-in
 * returns to the link, then "Continue as" and the green room. Use a context
 * of its own (SIGNED_OUT), never the host's.
 */
export async function producerJoins(page: Page, link: string): Promise<void> {
  ensureProducerAccount();
  await page.goto(link);
  await page.getByRole('button', { name: 'Sign in to join as producer' }).click({ timeout: 120_000 });
  await page.waitForURL((u) => u.pathname.startsWith('/signin'), { timeout: 60_000 });
  await page.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
  await page.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => u.pathname.startsWith('/join/'), { timeout: 120_000 });
  await page.getByRole('button', { name: new RegExp(`^Continue as ${E2E_PRODUCER.name}`) }).click({ timeout: 120_000 });
  await guestLeavesGreenRoom(page);
}

/** From the green room into the studio. */
export async function guestLeavesGreenRoom(page: Page, opts: { withoutDevices?: boolean } = {}): Promise<void> {
  // The join page has its own "Join now": wait for the green room so it is not mistaken for the green room's button.
  await expect(page.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });
  const allow = page.getByRole('button', { name: /Allow camera and mic/i });
  const enter = page.getByRole('button', { name: /^(Join now|Enter studio|Join as producer)/i });
  await expect(allow.or(enter).first()).toBeVisible({ timeout: 120_000 });
  if (opts.withoutDevices) {
    await page.getByRole('button', { name: /Join without camera or mic/i }).click();
  } else {
    // Playwright's WebKit mock camera sometimes never answers the request (measured: about 1 in 3 on the
    // iPhone profile); the green room then tells a person to reload, so the test does the same, up to 3 times.
    for (let attempt = 1; await allow.count(); attempt++) {
      await page.bringToFront();
      // The green room may already have permission and swap Allow for Join between the count and the click.
      await allow.click({ timeout: 5_000 }).catch(() => undefined);
      const answered = await enter.first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
      if (answered || attempt === 3) break;
      await page.reload();
      await expect(allow.or(enter).first()).toBeVisible({ timeout: 120_000 });
    }
    await enter.first().click({ timeout: 60_000 });
  }
  await expect(page.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });
}

/** A fresh context (own cookies and storage) for a second person. */
export async function newPerson(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT });
  return { ctx, page: await ctx.newPage() };
}

export interface SavedTrack { name: string; type: string; format: string; duration: number; status: string }

/**
 * Waits for the newest take since `since` to finish assembling, and for every
 * track to finish (each person's audio file is extracted after the take is
 * marked ready), then returns its tracks.
 */
export async function savedTracks(since: number, timeoutMs = 150_000): Promise<{ status: string; tracks: SavedTrack[] }> {
  const deadline = Date.now() + timeoutMs;
  let status = 'none';
  while (Date.now() < deadline) {
    status = mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(!r ? "none" : r.status !== "ready" ? r.status : db.tracks.countDocuments({recordingId:r._id,status:"processing"}) ? "tracks-processing" : "ready")`);
    if (status === 'ready' || status === 'failed') break;
    await new Promise((r) => setTimeout(r, 4000));
  }
  const json = mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify(r ? db.tracks.find({recordingId:r._id}).toArray().map(t=>{const u=db.users.findOne({_id:t.participantId},{name:1}); return {name:(u&&u.name)||String(t.participantId), type:t.type, format:t.format, duration:t.duration, status:t.status}}) : []))`);
  return { status, tracks: JSON.parse(json) as SavedTrack[] };
}

/**
 * Host brings a backstage guest on stage: the one named, or the first. A guest
 * of the same name from the previous test stays listed through its reconnect
 * grace (about 20 s after it left), so with a name this waits until only the
 * guest who just joined is listed, never bringing on the one who left.
 */
export async function bringOn(host: Page, name?: string): Promise<void> {
  if (!name) { await host.getByRole('button', { name: /Bring on/i }).first().click({ timeout: 60_000 }); return; }
  const card = host.getByRole('listitem', { name: `${name}, backstage` });
  await expect(card).toHaveCount(1, { timeout: 60_000 });
  await card.getByRole('button', { name: /Bring on/i }).click({ timeout: 60_000 });
}
