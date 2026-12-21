/**
 * Ask Cue's Publisher tools against real Publisher drafts, and the loopback
 * call against a server that serves HTTPS (owner report 2026-12-20: "Approve
 * the Publisher drafts for tomorrow" failed with `Agent tool threw TypeError`
 * on every tool: the dev server runs USE_HTTPS=true and the agent called it
 * over plain http, so every request failed with `TypeError: fetch failed`).
 *  - publisher_drafts_list and publisher_approve_draft read real rows through
 *    the real route (clip object, proposedAt as a date, fields);
 *  - odd shapes (clip as a bare id, missing clip, numeric time, no fields)
 *    never throw;
 *  - the loopback client reaches an HTTPS server with a local certificate,
 *    and the old plain-http call to it fails (the bug);
 *  - a tool that throws is logged with its message, cause and stack.
 *
 *   run:   npx tsx src/services/agent/__checks__/agent-tool-shapes-db.check.ts
 *   needs: CHECK_MONGO_URI (a throwaway database, dropped at the end),
 *          redis-server and openssl installed.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { check, finish, freePort, throwawayRedis } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { checkEnv, reservePort, seed, startApp, type Seed } from './agentHarness';
import type { InternalApi } from '../internalApi';
import type { DraftStore } from '../tools/types';

checkEnv('cue-agent-shapes');

const RUN = new mongoose.Types.ObjectId().toString();
const noDrafts: DraftStore = { async save() { throw new Error('unused'); }, async get() { return null; } };

async function toolsOver(api: InternalApi, userId: string) {
  const { CATALOG, loopTools } = await import('../tools/catalog');
  const { mongoConfirmer } = await import('../confirm');
  const tools = loopTools([...CATALOG], { api, drafts: noDrafts, userId, runId: RUN }, mongoConfirmer(RUN));
  const by = new Map(tools.map((t) => [t.definition.name, t]));
  let n = 0;
  return (name: string, input: Record<string, unknown>) => by.get(name)!.run(input, { signal: new AbortController().signal, toolUseId: `toolu_${++n}` });
}

async function seedDrafts(s: Seed): Promise<string[]> {
  const { PublisherDraft } = await import('../../../models/PublisherDraft');
  const { Project } = await import('../../../models/Project');
  const show = await Project.findById(s.show).lean<{ _id: mongoose.Types.ObjectId }>();
  const base = { workspaceId: s.ws, userId: new mongoose.Types.ObjectId(s.owner), accountId: new mongoose.Types.ObjectId(s.acc), platform: 'youtube', accountName: 'Channel', recordingId: s.rec, projectId: show!._id, copyBy: 'rules' as const, why: { clip: 'Strong hook', time: 'Your next posting time' } };
  const tomorrow = new Date(Date.now() + 86_400_000);
  const a = await PublisherDraft.create({ ...base, clipId: s.clip, clipTitle: 'Best <b>moment</b>', score: 82, proposedAt: tomorrow, fields: { title: 'Gear is not the point', description: 'Show up every week.', tags: ['podcast'], privacy: 'private', madeForKids: false } });
  const b = await PublisherDraft.create({ ...base, clipId: s.rawClip, clipTitle: '', score: 64, proposedAt: null, fields: {} });
  return [String(a._id), String(b._id)];
}

async function drafts(port: number, s: Seed): Promise<void> {
  const { loopbackApi } = await import('../internalApi');
  const call = await toolsOver(loopbackApi({ userId: s.owner, runId: RUN, baseUrl: `http://127.0.0.1:${port}` }), s.owner);
  const [a, b] = await seedDrafts(s);
  const r = await call('publisher_drafts_list', {});
  const head = r.content.split('<untrusted_data>')[0];
  check(r.ok && head.includes(a) && head.includes(b) && head.includes(String(s.clip)) && head.includes('"score":82'), 'publisher_drafts_list reads real drafts through the route', r.content.slice(0, 300));
  check(/"proposed_at":"\d{4}-\d\d-\d\dT/.test(head) && head.includes('"proposed_at":null'), 'proposed time as ISO, or null when not placed');
  check(!head.includes('Gear is not the point') && r.content.includes('Gear is not the point'), 'the words only inside the fence');
  const p = await call('publisher_approve_draft', { draft_id: a });
  check(p.ok && p.content.includes('waiting_for_approval'), 'publisher_approve_draft prepares an approval for a real draft', p.content.slice(0, 200));
  const missing = await call('publisher_approve_draft', { draft_id: new mongoose.Types.ObjectId().toString() });
  check(!missing.ok && /No pending Publisher draft/.test(missing.content), 'an unknown draft id is a plain refusal');
}

/** The same tools over a fake API answering every odd shape a draft might come in. */
async function oddShapes(): Promise<void> {
  const id = () => new mongoose.Types.ObjectId().toString();
  const ids = [id(), id(), id(), id()];
  const bareClip = id();
  const drafts = [
    { id: ids[0], platform: 'youtube', accountId: id(), clip: bareClip, score: 70, proposedAt: Date.now() + 3_600_000, fields: { title: 'x' } },
    { id: ids[1], platform: 'tiktok', accountId: id(), proposedAt: 'not a date' },
    { _id: ids[2], platform: 'x', clip: { _id: id(), score: '9' }, fields: null },
    { id: ids[3], clip: null, proposedAt: new Date().toISOString(), fields: 'words' },
    null, 'junk',
  ];
  const api: InternalApi = { async call() { return { status: 200, body: { success: true, drafts } }; } };
  const call = await toolsOver(api, new mongoose.Types.ObjectId().toString());
  const r = await call('publisher_drafts_list', {});
  check(r.ok && ids.every((x) => r.content.includes(x)), 'odd draft shapes never throw and keep every id', r.content.slice(0, 300));
  check(r.content.includes(bareClip) && /"proposed_at":"\d{4}-/.test(r.content), 'a bare clip id and a numeric time are read');
  const prep = await call('publisher_approve_draft', { draft_id: ids[3] });
  check(prep.ok || /approval|cannot/i.test(prep.content), 'approve prepare survives a missing clip', prep.content.slice(0, 200));
  const empty: InternalApi = { async call() { return { status: 200, body: {} }; } };
  const e = await (await toolsOver(empty, id()))('publisher_drafts_list', {});
  check(e.ok && e.content.includes('"drafts":[]'), 'an answer without drafts is an empty list');
}

function selfSignedCert(dir: string): { key: string; cert: string } {
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  return { key: fs.readFileSync(key, 'utf8'), cert: fs.readFileSync(cert, 'utf8') };
}

/** The dev server with USE_HTTPS: the agent's loopback call must speak https to it and accept its local certificate. */
async function overHttps(s: Seed): Promise<void> {
  const express = (await import('express')).default;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-agent-tls-'));
  try {
    const tls = selfSignedCert(dir);
    const app = express();
    app.use(express.json());
    app.use('/api/social', (await import('../../../routes/socialRoutes')).default);
    const port = await freePort();
    const server = await new Promise<https.Server>((r) => { const sv = https.createServer(tls, app).listen(port, '127.0.0.1', () => r(sv)); });
    try {
      const { loopbackApi } = await import('../internalApi');
      const call = await toolsOver(loopbackApi({ userId: s.owner, runId: RUN, baseUrl: `https://127.0.0.1:${port}` }), s.owner);
      const r = await call('publisher_drafts_list', {});
      check(r.ok && r.content.includes(String(s.clip)), 'the loopback call reaches an HTTPS dev server with a local certificate', r.content.slice(0, 200));
      const plain = await loopbackApi({ userId: s.owner, runId: RUN, baseUrl: `http://127.0.0.1:${port}` }).call('GET', '/api/social/publisher/drafts').then(() => 'answered', (e: Error) => e.name);
      check(plain !== 'answered', 'the bug: plain http to the HTTPS server fails (what every tool hit)', plain);
    } finally { server.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** A throwing tool: the model gets a plain line; the log carries the message, cause and stack, never the input. */
async function throwLog(): Promise<void> {
  const { runAgentLoop, errorFields } = await import('../loop');
  const f = errorFields(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) }));
  check(f.error === 'TypeError' && f.message === 'fetch failed' && (f.cause as { code?: string }).code === 'ECONNRESET' && typeof f.stack === 'string' && String(f.stack).includes('at '), 'errorFields: class, message, cause code and stack', f);
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write;
  let turn = 0;
  try {
    await runAgentLoop({
      model: async () => (++turn === 1
        ? { model: 'claude-sonnet-5-5', stopReason: 'tool_use', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, content: [{ type: 'tool_use', id: 't1', name: 'boom', input: { secret_words: 'PRIVATE TEXT' } }] }
        : { model: 'claude-sonnet-5-5', stopReason: 'end_turn', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, content: [{ type: 'text', text: 'ok' }] }),
      modelId: 'claude-sonnet-5-5', system: 's', task: 't',
      tools: [{ definition: { name: 'boom', description: 'd', input_schema: { type: 'object', properties: { secret_words: { type: 'string' } }, required: ['secret_words'], additionalProperties: false }, strict: true }, async run() { const o: Record<string, unknown> = {}; return (o.missing as { x: { ok: boolean; content: string } }).x; } }],
    });
  } finally { process.stderr.write = write; }
  const line = lines.find((l) => l.includes('Agent tool threw')) ?? '';
  check(/TypeError/.test(line) && /Cannot read properties of undefined/.test(line) && /"stack":/.test(line), 'the tool loop logs the message and stack of a throw', line.slice(0, 300));
  check(!line.includes('PRIVATE TEXT'), 'the log never carries the tool input');
}

async function main(): Promise<void> {
  const port = await reservePort();
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('agent-shapes');
  const app = await startApp(port);
  try {
    const s = await seed('shapes');
    await drafts(port, s);
    await oddShapes();
    await overHttps(s);
    await throwLog();
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    app.server.close();
    await closeCheckDb();
    redis.kill();
  }
  finish();
}

void main();
