/**
 * Show guests never start AI work on the show they were added to
 * (middleware/guestAiGate.ts), against a real local Mongo:
 * 1. Coverage: every route in routes/*.ts that is gated with
 *    requireActive('ai', ...) or uses one of AI_HANDLER_NAMES is matched by
 *    AI_ROUTES (full path from server.ts's mounts), except the
 *    workspace-level ones a guest can never reach (EXEMPT). A new AI route
 *    that is not listed fails here.
 * 2. Every AI_ROUTES entry exists on its real router.
 * 3. Over HTTP (the gate as server.ts mounts it, a signed sign-in token):
 *    a guest on the show gets 403 guest-no-ai on every AI route; a member
 *    and the same person on their own show pass through.
 *
 *   run:   npx tsx src/services/__checks__/guest-ai-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database) and a throwaway redis-server (routers load queues).
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import express from 'express';
import cookieParser from 'cookie-parser';
import type { AddressInfo } from 'node:net';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const SRC = path.resolve(__dirname, '../..');
/** Workspace-level AI (Engager, drips): the caller's current workspace, which a guest is not a member of. */
const EXEMPT = ['POST /api/engage/comments/:id/draft', 'POST /api/engage/sentiment/read', 'POST /api/social/drips/plan'];
const SAMPLE = '0123456789abcdef01234567';

/** `/api/x` mount of each route file, from server.ts. */
function mounts(): Map<string, string> {
  const server = fs.readFileSync(path.join(SRC, 'server.ts'), 'utf8');
  const files = new Map<string, string>();
  for (const m of server.matchAll(/import (\w+) from '\.\/routes\/(\w+)';/g)) files.set(m[1], m[2]);
  const out = new Map<string, string>();
  for (const m of server.matchAll(/app\.use\('([^']+)', (\w+)\)/g)) { const f = files.get(m[2]); if (f) out.set(f, m[1]); }
  return out;
}

async function coverage(): Promise<void> {
  const { AI_ROUTES, AI_HANDLER_NAMES } = await import('../../middleware/guestAiGate');
  const where = mounts();
  let seen = 0;
  for (const file of fs.readdirSync(path.join(SRC, 'routes'))) {
    const text = fs.readFileSync(path.join(SRC, 'routes', file), 'utf8');
    for (const m of text.matchAll(/router\.(get|post|put|patch|delete)\('([^']+)'[^\n]*/g)) {
      const line = m[0];
      const ai = line.includes("requireActive('ai'") || AI_HANDLER_NAMES.some((h) => new RegExp(`\\b${h}\\)`).test(line));
      if (!ai) continue;
      seen++;
      const full = `${where.get(file.replace(/\.ts$/, '')) ?? '?'}${m[2]}`;
      const key = `${m[1].toUpperCase()} ${full}`;
      if (EXEMPT.includes(key)) continue;
      const sample = full.replace(/:(\w+)/g, (_x, p: string) => (p === 'id' ? SAMPLE : 'x'));
      check(AI_ROUTES.some((r) => r.method === m[1].toUpperCase() && r.path.test(sample)), `the gate covers ${key}`);
    }
  }
  check(seen >= 20, 'the route files were read', seen);
}

function sampleUrl(source: string, ids: { rec: string; edit: string; clip: string }): string {
  const raw = source.replace(/^\^/, '').replace(/\\?\/\?\$$/, '').replace(/\$$/, '').replace(/\\\//g, '/').replace(/\(score\|fix\)/, 'fix').replace(/\[a-z-\]\+/g, 'x');
  const id = raw.startsWith('/api/edits') ? ids.edit : raw.startsWith('/api/clips') ? ids.clip : ids.rec;
  return raw.replace('([0-9a-fA-F]{24})', id);
}

async function overHttp(): Promise<void> {
  const { AI_ROUTES, guestAiGate } = await import('../../middleware/guestAiGate');
  const User = (await import('../../models/User')).default;
  const { Workspace } = await import('../../models/Workspace');
  const { Project, Recording, Edit, Export } = await import('../../models/Project');
  const { Clip } = await import('../../models/Clip');
  const { ShowGuest } = await import('../../models/ShowGuest');
  const { generateAccessToken } = await import('../../utils/jwt');
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true });
  const [own, gus] = await Promise.all([mk('Own Ga', 'own.ga@example.test'), mk('Gus Ga', 'gus.ga@example.test')]);
  const now = new Date();
  const ws = await Workspace.create({ name: 'AI team', ownerId: own._id, members: [{ userId: own._id, role: 'owner', joinedAt: now }] });
  const show = await Project.create({ userId: own._id, workspaceId: ws._id, name: 'Shared AI show' });
  const mine = await Project.create({ userId: gus._id, name: 'Guest own show' });
  const ids = async (projectId: unknown) => {
    const rec = await Recording.create({ projectId, name: 'T', duration: 5, status: 'ready' });
    const edit = await Edit.collection.insertOne({ projectId, recordingId: rec._id, userId: own._id, name: 'E', timeline: {} });
    const clip = await Clip.collection.insertOne({ projectId, recordingId: rec._id, userId: own._id, startSec: 0, endSec: 5 });
    const x = await Export.collection.insertOne({ projectId, recordingId: rec._id, userId: own._id, name: 'X', status: 'ready' });
    return { rec: String(rec._id), edit: String(edit.insertedId), clip: String(clip.insertedId), x: String(x.insertedId) };
  };
  const shared = await ids(show._id);
  const own2 = await ids(mine._id);
  await ShowGuest.create({ projectId: show._id, workspaceId: ws._id, email: 'gus.ga@example.test', userId: gus._id, role: 'editor', invitedBy: own._id });
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(guestAiGate);
  app.use((_req, res) => { res.status(404).json({ passed: true }); });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (token: string, r: { method: string; path: RegExp }, set: typeof shared, projectId: unknown) => {
    const res = await fetch(`${base}${sampleUrl(r.path.source, set)}`, {
      method: r.method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ recordingId: set.rec, projectId: String(projectId), source: { kind: 'clip', id: set.clip }, text: 'hi', voiceId: 'v' }),
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as { code?: string } };
  };
  try {
    const gT = generateAccessToken(gus);
    const oT = generateAccessToken(own);
    for (const r of AI_ROUTES) {
      // showOf null (Ask Cue runs): the caller's own workspace, nothing to refuse here.
      if (!r.showOf) continue;
      const g = await call(gT, r, shared, show._id);
      check(g.status === 403 && g.body.code === 'guest-no-ai', `a guest is refused: ${r.label}`, g);
      check((await call(oT, r, shared, show._id)).status === 404, `a member passes: ${r.label}`);
      check((await call(gT, r, own2, mine._id)).status === 404, `the guest passes on their own show: ${r.label}`);
      // Express routes case-insensitively and ignores a trailing slash (security review 2026-12-20): so must the gate.
      for (const variant of [(u: string) => u.toUpperCase().replace(/\/API\//, '/API/'), (u: string) => `${u}/`, (u: string) => u.replace('/api/', '/api//')]) {
        const res = await fetch(`${base}${variant(sampleUrl(r.path.source, shared))}`, {
          method: r.method, headers: { 'content-type': 'application/json', authorization: `Bearer ${gT}` },
          body: JSON.stringify({ recordingId: shared.rec, projectId: String(show._id), source: { kind: 'clip', id: shared.clip }, text: 'hi', voiceId: 'v' }),
        });
        check(res.status === 403, `a guest is refused on a case, slash or double-slash variant: ${r.label}`, res.status);
      }
    }
    check(AI_ROUTES.filter((r) => r.showOf).length >= 19, 'every AI route is walked', AI_ROUTES.length);
  } finally {
    srv.close();
    await Promise.all([ShowGuest.deleteMany({}), Recording.deleteMany({}), Edit.deleteMany({}), Clip.deleteMany({}), Export.deleteMany({}), Project.deleteMany({}), Workspace.deleteMany({}), User.deleteMany({ email: /\.ga@example\.test$/ })]);
  }
}

async function routesExist(): Promise<void> {
  const { AI_ROUTES } = await import('../../middleware/guestAiGate');
  const where = mounts();
  const stacks: Array<{ prefix: string; method: string; path: string }> = [];
  for (const [file, prefix] of where) {
    if (!['recordingRoutes', 'clipRoutes', 'editRoutes', 'quoteRoutes', 'seoRoutes', 'voiceRoutes', 'askCueRoutes'].includes(file)) continue;
    const router = (await import(`../../routes/${file}`)).default as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> };
    for (const l of router.stack) if (l.route) for (const m of Object.keys(l.route.methods)) stacks.push({ prefix, method: m.toUpperCase(), path: l.route.path });
  }
  for (const r of AI_ROUTES) {
    const hit = stacks.some((s) => s.method === r.method && r.path.test(`${s.prefix}${s.path}`.replace(/:(\w+)/g, (_x, p: string) => (p === 'id' ? SAMPLE : 'x'))));
    check(hit, `AI_ROUTES entry exists on its router: ${r.label}`);
  }
}

async function main(): Promise<void> {
  await openCheckDb('guest-ai');
  try {
    await coverage();
    await routesExist();
    await overHttp();
  } finally {
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
