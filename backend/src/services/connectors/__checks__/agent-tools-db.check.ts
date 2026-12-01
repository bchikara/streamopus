/**
 * Jira, Asana, Notion and Google Calendar against a real local Mongo, with
 * stubbed fetch (services/connectors/). For each: connect through state +
 * cookie with tokens stored sealed; a create whose answer was lost is never
 * made twice (the retry finds it: Jira by label after the settle wait,
 * Asana by external id, Notion by the marker on the page or its row in the
 * database, Calendar by its fixed event id); two approves at once make one;
 * a crashed run taken over looks first; disconnect revokes where the tool
 * can (not Jira, which has no revoke); the recap and the calendar draft are
 * host-only; the calendar never runs by autopilot; someone who cannot read
 * the meeting gets 404 from the routes; account deletion revokes the rest.
 *
 *   run:   npx tsx src/services/connectors/__checks__/agent-tools-db.check.ts
 *   needs: a local mongod on :27017. Uses its own throwaway database
 *          (opus-agent-tools-<time>), dropped at the end. Point REDIS_HOST/PORT at
 *          a throwaway redis-server (queues are imported).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-agent-tools-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;

import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import type { Request, Response } from 'express';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

const creds = { clientId: 'cid', clientSecret: 'cs' };
const cfg = {
  creds: { linear: creds, slack: creds, jira: creds, asana: creds, notion: creds, 'google-calendar': creds },
  publicApiUrl: 'https://api.test', frontendUrl: 'https://app.test',
};
const DB = `opus-agent-tools-${Date.now().toString(36)}`;
const LATER = () => Date.now() + 2 * 60_000;
const SITE = { id: 'cloud-1', url: 'https://acme.atlassian.net', name: 'Acme' };
const PROJECTS = { values: [{ id: '10', key: 'ENG', name: 'Engineering', issueTypes: [{ id: '2', name: 'Task', subtask: false }] }] };

type FakeRes = Response & { code: number; body: unknown };
function fakeRes(): FakeRes {
  const r = { code: 200, body: undefined as unknown } as FakeRes;
  const self = r as unknown as Record<string, unknown>;
  self.status = (c: number) => { r.code = c; return r; };
  self.json = (b: unknown) => { r.body = b; return r; };
  return r;
}

async function main(): Promise<void> {
  // Indexes are built below on purpose; background auto-indexing would re-create the database after it is dropped.
  mongoose.set('autoIndex', false);
  await mongoose.connect(`mongodb://localhost:27017/${DB}`);
  const { stubHttp } = await import('../../social/__checks__/stub');
  const User = (await import('../../../models/User')).default;
  const Meeting = (await import('../../../models/Meeting')).default;
  const Session = (await import('../../../models/Session')).default;
  const { Connection } = await import('../../../models/Connection');
  const { AgentAction, AgentActionLog } = await import('../../../models/AgentAction');
  const conns = await import('../connections');
  const run = await import('../runAction');
  const { agentView } = await import('../agentState');
  const { refOf } = await import('../restCall');
  const { eventIdFor } = await import('../googleCalendarApi');
  const ctl = await import('../../../controllers/meetingAgentController');
  // A fresh database: build the unique indexes (the run-once claim) before anything is written.
  const { ConnectionOAuthState } = await import('../../../models/Connection');
  await Promise.all([AgentAction.createIndexes(), Connection.createIndexes(), ConnectionOAuthState.createIndexes(), Meeting.createIndexes()]);
  type Stub = ReturnType<typeof stubHttp>;

  const tag = Date.now().toString(36);
  const [host, sam, stranger] = await User.create([
    { name: 'Riya Host', email: `riya-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Sam Lee', email: `sam-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Nobody', email: `nobody-${tag}@example.test`, provider: 'local', emailVerified: true },
  ]);
  const ids = [host, sam, stranger].map((u) => String(u._id));
  const session = await Session.create({ userId: host._id, name: 'Weekly sync', kind: 'meeting', date: new Date(), startTime: '10:00', endTime: '10:30', timezone: 'UTC' });
  const meeting = (name: string, actions: Array<{ id: string; text: string; owner: string; ownerUserId: string; due?: string }>) => Meeting.create({
    sessionId: session._id, userId: host._id, name, status: 'ended', startedAt: new Date(Date.now() - 3600_000), endedAt: new Date(Date.now() - 1800_000),
    people: [{ userId: ids[0], name: 'Riya Host' }, { userId: ids[1], name: 'Sam Lee' }],
    notes: { summary: 'Budget agreed.', decisions: [{ id: 'd1', text: 'Ship Friday' }], source: 'edited', writtenAt: new Date(), actions: actions.map((a) => ({ ...a, done: false })) },
  });
  const m = await meeting('Weekly sync', [
    { id: 'a1', text: 'Send the budget', owner: 'Sam Lee', ownerUserId: ids[1], due: '2026-12-04' },
    { id: 'a2', text: 'Book the room', owner: 'Riya Host', ownerUserId: ids[0] },
  ]);
  const m2 = await meeting('Planning', [{ id: 'b1', text: 'Draft the plan', owner: 'Riya Host', ownerUserId: ids[0] }]);

  const connect = async (tool: 'jira' | 'asana' | 'notion' | 'google-calendar', s: Stub): Promise<URL> => {
    const start = await conns.startConnect(ids[0], tool, 'https://api.test', undefined, cfg);
    const url = new URL(start.url);
    const r = await conns.finishConnect(tool, { code: 'c', state: url.searchParams.get('state') ?? '' }, start.bind, s.http, cfg);
    check(r.ok, `${tool} connected`, r);
    const raw = await mongoose.connection.collection('connections').findOne({ userId: host._id, tool });
    check(Boolean(raw) && !JSON.stringify(raw).includes(`${tool}-access`) && !JSON.stringify(raw).includes(`${tool}-refresh`), `${tool} tokens stored sealed`);
    return url;
  };
  const approve = (mm: typeof m, key: string, s: Stub, opts: { who?: number; now?: () => number; title?: string } = {}) =>
    run.approve(mm, ids[opts.who ?? 0], (opts.who ?? 0) === 0, key, opts.title ? { title: opts.title } : {}, 'manual', { http: s.http, cfg, now: opts.now });
  const rowOf = async (mm: typeof m, key: string) => AgentAction.findOne({ meetingId: mm._id, userId: host._id, key });

  try {
    await jira();
    await asana();
    await notion();
    await calendar();
    await readers();
    await deletion();
  } finally {
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect().catch(() => undefined);
    fs.rmSync(outbox, { recursive: true, force: true });
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);

  async function jira(): Promise<void> {
    const url = await connect('jira', stubHttp([
      { status: 200, json: { access_token: 'jira-access', refresh_token: 'jira-refresh', expires_in: 3600 } },
      { status: 200, json: { account_id: 'acc1', name: 'Riya' } }, { status: 200, json: [SITE] }, { status: 200, json: PROJECTS },
    ]));
    check(url.searchParams.get('code_challenge') === null && url.searchParams.get('audience') === 'api.atlassian.com', 'jira connect: state + cookie, no PKCE');
    // a1: the answer is lost; Try again at once waits for Jira's search to settle; later it searches, finds nothing, creates once.
    const lost = await approve(m, 'task:jira:a1', stubHttp([new Error('offline')]), { title: 'Send the Q4 budget' });
    const row = await rowOf(m, 'task:jira:a1');
    check(lost.state === 'failed' && Boolean(row?.sentAt), 'jira: lost answer fails, the send is noted', lost);
    const early = stubHttp([{ status: 200, json: { issues: [] } }]);
    const e = await approve(m, 'task:jira:a1', early);
    check(e.state === 'failed' && e.error?.includes('settling') === true && early.sent.length === 1, 'jira: retry within a minute looks, then waits (no create)', { e, sent: early.sent.map((x) => x.url) });
    const later = stubHttp([{ status: 200, json: { issues: [] } }, { status: 201, json: { id: '100', key: 'ENG-7' } }]);
    const ok = await approve(m, 'task:jira:a1', later, { now: LATER });
    const fields = (JSON.parse(later.sent[1]?.body ?? '{}') as { fields?: { labels?: string[]; summary?: string; duedate?: string } }).fields;
    check(ok.state === 'done' && ok.result?.label === 'ENG-7' && ok.result.url === 'https://acme.atlassian.net/browse/ENG-7', 'jira: retry after the wait makes the issue and links it', ok);
    check(fields?.labels?.includes(`cue-${refOf(String(row?._id))}`) === true && fields.summary === 'Send the Q4 budget' && fields.duedate === '2026-12-04', 'jira: label, edited title, due date', fields);
    const again = stubHttp([]);
    check((await approve(m, 'task:jira:a1', again)).state === 'done' && again.sent.length === 0, 'jira: approve again sends nothing');
    // a2: Jira made it but the answer was lost; the retry finds it by label and never creates a second.
    await approve(m, 'task:jira:a2', stubHttp([new Error('reset')]));
    const found = stubHttp([{ status: 200, json: { issues: [{ id: '101', key: 'ENG-8' }] } }]);
    const f = await approve(m, 'task:jira:a2', found, { now: LATER });
    check(f.state === 'done' && f.result?.label === 'ENG-8' && found.sent.length === 1, 'jira: made-but-lost is found by label, no second create', { f, n: found.sent.length });
    // A crashed run (stale 'running' after a send) is taken over by looking first.
    await AgentAction.updateOne({ meetingId: m._id, key: 'task:jira:a2' }, { $set: { status: 'running', startedAt: new Date(Date.now() - 10 * 60_000), sentAt: new Date(Date.now() - 10 * 60_000) }, $unset: { result: 1 } });
    const take = stubHttp([{ status: 200, json: { issues: [{ id: '101', key: 'ENG-8' }] } }]);
    const t = await approve(m, 'task:jira:a2', take);
    check(t.state === 'done' && take.sent.length === 1 && take.sent[0].url.endsWith('/search/jql'), 'jira: crashed run taken over by searching, no create', t);
    const rev = stubHttp([]);
    check(await conns.disconnect(ids[0], 'jira', rev.http, cfg) && rev.sent.length === 0 && (await Connection.countDocuments({ userId: host._id, tool: 'jira' })) === 0, 'jira disconnect forgets (Atlassian has no revoke)');
  }

  async function asana(): Promise<void> {
    const url = await connect('asana', stubHttp([
      { status: 200, json: { access_token: 'asana-access', refresh_token: 'asana-refresh', expires_in: 3600 } },
      { status: 200, json: { data: { gid: 'u1', name: 'Riya', workspaces: [{ gid: 'w1', name: 'Acme' }] } } },
    ]));
    check(url.searchParams.get('code_challenge_method') === 'S256', 'asana connect uses PKCE');
    await approve(m, 'task:asana:a1', stubHttp([new Error('offline')]));
    const found = stubHttp([{ status: 200, json: { data: { gid: 't1', permalink_url: 'https://app.asana.com/0/0/t1' } } }]);
    const f = await approve(m, 'task:asana:a1', found);
    const row = await rowOf(m, 'task:asana:a1');
    check(f.state === 'done' && found.sent.length === 1 && found.sent[0].url.includes(`/tasks/external:cue-${refOf(String(row?._id))}`), 'asana: made-but-lost is found by external id, no second create', f);
    const twice = stubHttp([{ status: 201, json: { data: { gid: 't2' } } }, { status: 201, json: { data: { gid: 't3' } } }]);
    const both = await Promise.allSettled([0, 1].map(() => approve(m2, 'task:asana:b1', twice)));
    check(twice.sent.length === 1 && both.some((r) => r.status === 'fulfilled' && r.value.state === 'done'), 'asana: two approves at once make one task', twice.sent.length);
    const rev = stubHttp([{ status: 200, json: {} }]);
    check(await conns.disconnect(ids[0], 'asana', rev.http, cfg) && rev.sent[0]?.url === 'https://app.asana.com/-/oauth_revoke' && new URLSearchParams(rev.sent[0].body).get('token') === 'asana-refresh', 'asana disconnect revokes the refresh token');
  }

  async function notion(): Promise<void> {
    await connect('notion', stubHttp([
      { status: 200, json: { access_token: 'notion-access', bot_id: 'bot1', workspace_id: 'nw', workspace_name: 'Acme', owner: { type: 'user', user: { id: 'nu', name: 'Riya' } } } },
      { status: 200, json: { results: [{ object: 'page', id: 'p1', properties: { title: { type: 'title', title: [{ plain_text: 'Team notes' }] } } }] } },
    ]));
    const reader = await approve(m, 'recap:notion', stubHttp([]), { who: 1 }).catch((e: unknown) => e);
    check(reader instanceof run.AgentRefusal && reader.status === 403, 'notion recap is host-only', reader);
    await approve(m, 'recap:notion', stubHttp([new Error('offline')]));
    const row = await rowOf(m, 'recap:notion');
    const marker = `#cue-${refOf(String(row?._id))}`;
    const early = stubHttp([{ status: 200, json: { results: [], has_more: false } }]);
    const e = await approve(m, 'recap:notion', early);
    check(e.state === 'failed' && early.sent.length === 1 && early.sent[0].method === 'GET', 'notion: retry within a minute looks, then waits (no append)', e);
    const block = { type: 'heading_2', heading_2: { rich_text: [{ text: { content: 'Recap', link: { url: `https://app.test/dashboard/library/meeting/${String(m._id)}${marker}` } } }] } };
    const seen = stubHttp([{ status: 200, json: { results: [block], has_more: false } }]);
    const s = await approve(m, 'recap:notion', seen, { now: LATER });
    check(s.state === 'done' && seen.sent.length === 1 && s.result?.url === 'https://www.notion.so/p1', 'notion page: made-but-lost is found by its marker, no second append', s);
    // A database target: picked from Notion's list; a lost create is found by its row (title, Cue's bot, time).
    const pick = stubHttp([{ status: 200, json: { results: [{ object: 'database', id: 'd1', title: [{ plain_text: 'Meetings' }] }] } }]);
    await conns.updateConnection(ids[0], 'notion', { targetId: 'database:d1' }, pick.http, cfg);
    const c = await Connection.findOne({ userId: host._id, tool: 'notion' });
    check(c?.target?.id === 'database:d1' && c.meta?.targetKind === 'database' && c.meta.botId === 'bot1', 'notion database picked, bot kept', c?.meta);
    const db = { status: 200, json: { properties: { Name: { type: 'title' } } } };
    await approve(m2, 'recap:notion', stubHttp([db, new Error('offline')]));
    const rowFound = stubHttp([db, { status: 200, json: { results: [{ id: 'r1', url: 'https://www.notion.so/r1', created_by: { id: 'bot1' } }] } }]);
    const r = await approve(m2, 'recap:notion', rowFound, { now: LATER });
    check(r.state === 'done' && r.result?.url === 'https://www.notion.so/r1' && !rowFound.sent.some((x) => x.url.endsWith('/v1/pages')), 'notion database: made-but-lost row found, no second page', r);
  }

  async function calendar(): Promise<void> {
    const url = await connect('google-calendar', stubHttp([
      { status: 200, json: { access_token: 'google-calendar-access', refresh_token: 'google-calendar-refresh', expires_in: 3599, scope: 'openid email https://www.googleapis.com/auth/calendar.events' } },
      { status: 200, json: { sub: 'g1', email: 'riya@example.test' } },
    ]));
    check(url.searchParams.get('include_granted_scopes') === 'true', 'calendar connect asks with incremental consent');
    const v = await agentView(m, ids[0], true, cfg);
    const p = v.proposals.find((x) => x.key === 'event:google-calendar');
    check(Boolean(p) && p?.detail.includes('1 invitee from this meeting') === true, 'calendar draft proposed with the one person who has an email', p);
    const auto = await conns.updateConnection(ids[0], 'google-calendar', { autopilot: true }, stubHttp([]).http, cfg).catch((x: unknown) => x);
    check(auto instanceof Error, 'calendar autopilot cannot be turned on');
    const byAuto = await run.approve(m, ids[0], true, 'event:google-calendar', {}, 'autopilot', { http: stubHttp([]).http, cfg }).catch((x: unknown) => x);
    check(byAuto instanceof run.AgentRefusal && byAuto.code === 'approve-only', 'calendar never runs by autopilot', byAuto);
    const first = stubHttp([new Error('offline')]);
    await approve(m, 'event:google-calendar', first, { title: 'Weekly sync, part 2' });
    const dup = stubHttp([{ status: 409, json: { error: { message: 'duplicate' } } }, { status: 200, json: { id: 'x', htmlLink: 'https://calendar.google.com/event?eid=1' } }]);
    const d = await approve(m, 'event:google-calendar', dup, { title: 'Weekly sync, part 2' });
    const row = await rowOf(m, 'event:google-calendar');
    const sentA = JSON.parse(first.sent[0]?.body ?? '{}') as { id?: string; status?: string; summary?: string; attendees?: Array<{ email: string }> };
    const sentB = JSON.parse(dup.sent[0]?.body ?? '{}') as { id?: string };
    check(d.state === 'done' && d.result?.url === 'https://calendar.google.com/event?eid=1', 'calendar: retry reads back the event the first try made', d);
    check(sentA.id === eventIdFor(String(row?._id)) && sentB.id === sentA.id && sentA.status === 'tentative' && sentA.summary === 'Weekly sync, part 2', 'calendar: same fixed id both times, tentative, edited title', sentA);
    check(JSON.stringify(sentA.attendees) === JSON.stringify([{ email: `sam-${tag}@example.test` }]) && first.sent[0].url.endsWith('sendUpdates=none'), 'calendar: attendees with emails, no invites sent', sentA.attendees);
  }

  async function readers(): Promise<void> {
    const reqOf = (uid: string, body: Record<string, unknown> = {}) => ({ params: { id: String(m._id) }, user: { userId: uid }, body } as unknown as Request);
    const a = fakeRes();
    await ctl.getAgent(reqOf(ids[2]), a);
    const b = fakeRes();
    await ctl.postRun(reqOf(ids[2], { key: 'task:asana:a1' }), b);
    const c = fakeRes();
    await ctl.postSkip(reqOf(ids[2], { key: 'task:asana:a1', skip: true }), c);
    check(a.code === 404 && b.code === 404 && c.code === 404, 'someone who cannot read the meeting gets 404 on every agent route', [a.code, b.code, c.code]);
    const s = fakeRes();
    await ctl.getAgent(reqOf(ids[1]), s);
    const keys = ((s.body as { proposals?: Array<{ key: string }> }).proposals ?? []).map((x) => x.key);
    check(s.code === 200 && !keys.some((k) => k.startsWith('recap:') || k.startsWith('event:')), 'a reader sees no recap or calendar draft', keys);
  }

  async function deletion(): Promise<void> {
    const logs = new Set((await AgentActionLog.find({ userId: host._id }).lean<Array<{ event: string }>>()).map((l) => l.event));
    check(['connected', 'disconnected', 'approved', 'done', 'failed'].every((e) => logs.has(e)), 'audit log has each step', [...logs]);
    const all = stubHttp([{ status: 200, json: {} }, { status: 200, json: {} }]);
    const n = await conns.revokeAllConnectionsOf(ids[0], all.http, cfg);
    const urls = all.sent.map((x) => x.url).sort();
    check(n === 2 && urls.join() === 'https://api.notion.com/v1/oauth/revoke,https://oauth2.googleapis.com/revoke', 'account deletion revokes Notion and Google', urls);
    check((await Connection.countDocuments({ userId: host._id })) === 0, 'account deletion removes every connection');
  }
}

main().catch(async (error: unknown) => {
  process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
  await mongoose.connection.dropDatabase().catch(() => undefined);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
