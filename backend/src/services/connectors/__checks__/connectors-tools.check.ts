// Standalone check for the Jira, Asana, Notion and Google Calendar connectors, with stubbed fetch (no network, no database).
//
//   run (from backend/):  npx tsx src/services/connectors/__checks__/connectors-tools.check.ts
//
// Asserts, per tool: the authorize address (Atlassian audience + offline_access, no PKCE; Asana and
// Google PKCE S256; Google incremental consent, offline, calendar.events; Notion owner=user), the
// code exchange (JSON vs form, Basic for Notion, the verifier), refresh keeps or rotates the refresh
// token, revoke where the tool has one (Jira has none), profiles and default targets, the picker
// lists (Jira sites and projects with an issue type, Asana My tasks and projects, Notion pages and
// databases), what each create sends, how each finds what an earlier attempt made (Jira label search,
// Asana external id, Notion marker on the page and its row in a database, Calendar fixed event id and
// "duplicate" read back), and error words (401 auth, 429 transient, Google rate limit transient, a
// refused label stops). Then the rules: the last-connected task tool wins, Asana says "task", the
// Notion recap and the calendar draft are host-only, the calendar asks to connect only when set up,
// the next-meeting slot, keys, and workspace policy per tool.

import assert from 'node:assert/strict';
import { asanaAuthUrl, asanaExchange, asanaProfile, asanaRevoke, asanaTargets, createAsanaTask, findExternal, ASANA_REVOKE_URL, ASANA_TOKEN_URL } from '../asanaApi';
import { calendarAuthUrl, calendarExchange, calendarRefresh, eventIdFor, insertEvent, EVENTS_SCOPE, GOOGLE_TOKEN_URL } from '../googleCalendarApi';
import { createJiraIssue, findByLabel, jiraAuthUrl, jiraExchange, jiraProfile, jiraRefresh, jiraTargets, ATLASSIAN_TOKEN_URL } from '../jiraApi';
import { appendToPage, createRow, findInDatabase, findOnPage, notionAuthUrl, notionExchange, notionTargets, NOTION_VERSION, SCAN_PAGES } from '../notionApi';
import { notionBlocks, jiraDescription } from '../messages';
import { PROVIDERS } from '../providers';
import { actionKey, CONNECTOR_TOOLS, parseKey } from '../catalogue';
import { buildProposals, nextSlot, whenLabel, type ProposalInput } from '../proposals';
import { refOf } from '../restCall';
import { ConnectorError } from '../types';
import { policyOf, readPolicyPatch } from '../../../utils/meetingPolicy';
import { toolAllowed } from '../../meetingPolicy';
import { check, done, stubHttp } from '../../social/__checks__/stub';

const creds = { clientId: 'cid', clientSecret: 'csecret' };
const NOW = Date.UTC(2026, 11, 1, 12);
const SITE = { id: 'cloud-1', url: 'https://acme.atlassian.net', name: 'Acme' };
const rejects = (p: Promise<unknown>, kind: string): Promise<void> => assert.rejects(p, (e: unknown) => e instanceof ConnectorError && e.kind === kind);
const ref = { name: 'Weekly sync', day: 'Tuesday, December 1', link: 'https://app.test/dashboard/library/meeting/m1' };
const item = { id: 'a1', text: 'Send the budget', owner: 'Sam', due: '2026-12-04', done: false };

async function jiraChecks(): Promise<void> {
  await check('jira authorize: audience, offline_access, consent, no PKCE', () => {
    const u = new URL(jiraAuthUrl({ creds, redirectUri: 'https://api.test/api/connectors/oauth/jira/callback', state: 's1' }));
    assert.equal(u.origin + u.pathname, 'https://auth.atlassian.com/authorize');
    assert.equal(u.searchParams.get('audience'), 'api.atlassian.com');
    assert.equal(u.searchParams.get('scope'), 'read:jira-work write:jira-work read:me offline_access');
    assert.equal(u.searchParams.get('prompt'), 'consent');
    assert.equal(u.searchParams.get('code_challenge'), null);
    assert.equal(PROVIDERS.jira.pkce, false);
    assert.equal(PROVIDERS.jira.revoke, undefined);
  });
  await check('jira exchange is JSON; refresh rotates the refresh token; dead grant is reconnect', async () => {
    const s = stubHttp([{ status: 200, json: { access_token: 'at', refresh_token: 'rt1', expires_in: 3600, scope: 'read:jira-work write:jira-work' } }]);
    const g = await jiraExchange(s.http, { creds, code: 'c', redirectUri: 'https://api.test/cb', now: NOW });
    assert.equal(s.sent[0].url, ATLASSIAN_TOKEN_URL);
    assert.equal(s.sent[0].headers['content-type'], 'application/json');
    assert.equal(JSON.parse(s.sent[0].body).grant_type, 'authorization_code');
    assert.equal(g.expiresAt?.getTime(), NOW + 3600_000);
    const r = await jiraRefresh(stubHttp([{ status: 200, json: { access_token: 'at2', refresh_token: 'rt2', expires_in: 3600 } }]).http, creds, 'rt1');
    assert.equal(r.refreshToken, 'rt2');
    await rejects(jiraRefresh(stubHttp([{ status: 403, json: { error: 'invalid_grant' } }]).http, creds, 'rt1'), 'reconnect');
  });
  const projects = { values: [
    { id: '10', key: 'ENG', name: 'Engineering', issueTypes: [{ id: '1', name: 'Bug', subtask: false }, { id: '2', name: 'Task', subtask: false }] },
    { id: '11', key: 'SUB', name: 'Only subtasks', issueTypes: [{ id: '9', name: 'Sub-task', subtask: true }] },
  ] };
  await check('jira profile: Atlassian account, first project of the first site, issue type Task', async () => {
    const s = stubHttp([{ status: 200, json: { account_id: 'acc1', name: 'Riya' } }, { status: 200, json: [SITE] }, { status: 200, json: projects }]);
    const p = await jiraProfile(s.http, { accessToken: 'at', scopes: [] });
    assert.equal(p.accountName, 'Riya (Acme)');
    assert.deepEqual(p.target, { id: 'cloud-1/10', name: 'Engineering (ENG)' });
    assert.deepEqual(p.meta, { siteId: 'cloud-1', siteUrl: 'https://acme.atlassian.net', issueTypeId: '2' });
    assert.match(s.sent[2].url, /^https:\/\/api\.atlassian\.com\/ex\/jira\/cloud-1\/rest\/api\/3\/project\/search\?.*expand=issueTypes/);
  });
  await check('jira targets: grouped by site, sub-task-only projects left out', async () => {
    const t = await jiraTargets(stubHttp([{ status: 200, json: [SITE] }, { status: 200, json: projects }]).http, 'at');
    assert.deepEqual(t.map((x) => [x.id, x.group]), [['cloud-1/10', 'Acme']]);
  });
  const input = { siteId: 'cloud-1', siteUrl: SITE.url, projectId: '10', issueTypeId: '2', title: 'Send the budget', description: jiraDescription(item, ref), labels: ['cue', 'cue-abc'], dueDate: '2026-12-04' };
  await check('jira create: fields, label, ADF description; a refused due date is dropped once', async () => {
    const s = stubHttp([{ status: 400, json: { errors: { duedate: 'Field cannot be set' } } }, { status: 201, json: { id: '100', key: 'ENG-7' } }]);
    const issue = await createJiraIssue(s.http, 'at', input);
    assert.deepEqual(issue, { id: '100', key: 'ENG-7', url: 'https://acme.atlassian.net/browse/ENG-7' });
    const first = JSON.parse(s.sent[0].body).fields;
    assert.deepEqual(first.labels, ['cue', 'cue-abc']);
    assert.equal(first.duedate, '2026-12-04');
    assert.equal(first.description.type, 'doc');
    assert.equal(JSON.parse(s.sent[1].body).fields.duedate, undefined);
    assert.equal(s.sent[0].headers.authorization, 'Bearer at');
  });
  await check('jira create: no labels field stops (it is the duplicate guard); 401 auth; 429 transient', async () => {
    await rejects(createJiraIssue(stubHttp([{ status: 400, json: { errors: { labels: 'not on screen' } } }]).http, 'at', input), 'fatal');
    await rejects(createJiraIssue(stubHttp([{ status: 401, json: {} }]).http, 'at', input), 'auth');
    await rejects(createJiraIssue(stubHttp([{ status: 429, json: {} }]).http, 'at', input), 'transient');
  });
  await check('jira lookup by label: JQL with the label; nothing found is null', async () => {
    const s = stubHttp([{ status: 200, json: { issues: [{ id: '100', key: 'ENG-7' }] } }, { status: 200, json: { issues: [] } }]);
    assert.equal((await findByLabel(s.http, 'at', 'cloud-1', SITE.url, 'cue-abc'))?.key, 'ENG-7');
    assert.equal(JSON.parse(s.sent[0].body).jql, 'labels = "cue-abc"');
    assert.match(s.sent[0].url, /\/search\/jql$/);
    assert.equal(await findByLabel(s.http, 'at', 'cloud-1', SITE.url, 'cue-abc'), null);
  });
}

async function asanaChecks(): Promise<void> {
  await check('asana authorize: PKCE S256 and granular scopes; exchange sends the verifier', async () => {
    const u = new URL(asanaAuthUrl({ creds, redirectUri: 'https://api.test/cb', state: 's', challenge: 'ch' }));
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(u.searchParams.get('scope'), 'tasks:read tasks:write projects:read workspaces:read users:read');
    const s = stubHttp([{ status: 200, json: { access_token: 'at', refresh_token: 'rt', expires_in: 3600 } }]);
    await asanaExchange(s.http, { creds, code: 'c', redirectUri: 'https://api.test/cb', verifier: 'v1' });
    assert.equal(s.sent[0].url, ASANA_TOKEN_URL);
    assert.equal(new URLSearchParams(s.sent[0].body).get('code_verifier'), 'v1');
  });
  const me = { data: { gid: 'u1', name: 'Riya', workspaces: [{ gid: 'w1', name: 'Acme' }] } };
  await check('asana profile: My tasks in the first workspace; targets add projects', async () => {
    const p = await asanaProfile(stubHttp([{ status: 200, json: me }]).http, { accessToken: 'at', scopes: [] });
    assert.deepEqual(p.target, { id: 'ws:w1', name: 'My tasks (Acme)' });
    const t = await asanaTargets(stubHttp([{ status: 200, json: me }, { status: 200, json: { data: [{ gid: 'p1', name: 'Launch' }] } }]).http, 'at');
    assert.deepEqual(t.map((x) => x.id), ['ws:w1', 'proj:p1']);
    assert.equal(t[1].meta?.workspaceId, 'w1');
  });
  await check('asana create: project or My tasks, due date, external id', async () => {
    const s = stubHttp([{ status: 201, json: { data: { gid: 't1', name: 'x', permalink_url: 'https://app.asana.com/0/1/t1' } } }, { status: 201, json: { data: { gid: 't2' } } }]);
    const t = await createAsanaTask(s.http, 'at', { target: 'proj:p1', workspaceId: 'w1', title: 'Send', notes: 'n', dueOn: '2026-12-04', externalId: 'cue-abc' });
    assert.equal(t.url, 'https://app.asana.com/0/1/t1');
    const d = JSON.parse(s.sent[0].body).data;
    assert.deepEqual([d.projects, d.due_on, d.external.gid, d.workspace], [['p1'], '2026-12-04', 'cue-abc', undefined]);
    await createAsanaTask(s.http, 'at', { target: 'ws:w1', workspaceId: 'w1', title: 'Send', notes: 'n', externalId: 'cue-abd' });
    const d2 = JSON.parse(s.sent[1].body).data;
    assert.deepEqual([d2.workspace, d2.assignee, d2.projects], ['w1', 'me', undefined]);
  });
  await check('asana lookup by external id; a create refused because it exists returns that task', async () => {
    const s = stubHttp([{ status: 404, json: { errors: [{ message: 'Not found' }] } }]);
    assert.equal(await findExternal(s.http, 'at', 'cue-abc'), null);
    assert.match(s.sent[0].url, /\/tasks\/external:cue-abc\?/);
    const dup = stubHttp([{ status: 400, json: { errors: [{ message: 'external gid taken' }] } }, { status: 200, json: { data: { gid: 't1', permalink_url: 'https://app.asana.com/0/1/t1' } } }]);
    assert.equal((await createAsanaTask(dup.http, 'at', { target: 'ws:w1', workspaceId: 'w1', title: 'x', notes: '', externalId: 'cue-abc' })).gid, 't1');
  });
  await check('asana revoke posts the token with the client credentials', async () => {
    const s = stubHttp([{ status: 200, json: {} }]);
    assert.equal(await asanaRevoke(s.http, creds, 'rt'), true);
    assert.equal(s.sent[0].url, ASANA_REVOKE_URL);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(s.sent[0].body)), { client_id: 'cid', client_secret: 'csecret', token: 'rt' });
  });
}

async function notionChecks(): Promise<void> {
  await check('notion authorize owner=user; exchange uses Basic and keeps the bot id', async () => {
    const u = new URL(notionAuthUrl({ creds, redirectUri: 'https://api.test/cb', state: 's' }));
    assert.equal(u.searchParams.get('owner'), 'user');
    const s = stubHttp([{ status: 200, json: { access_token: 'nt', bot_id: 'bot1', workspace_id: 'w', workspace_name: 'Acme', owner: { type: 'user', user: { id: 'u', name: 'Riya' } } } }]);
    const g = await notionExchange(s.http, { creds, code: 'c', redirectUri: 'https://api.test/cb' });
    assert.equal(s.sent[0].headers.authorization, `Basic ${Buffer.from('cid:csecret').toString('base64')}`);
    assert.equal(g.extra?.botId, 'bot1');
  });
  await check('notion targets: shared pages and databases with titles', async () => {
    const s = stubHttp([{ status: 200, json: { results: [
      { object: 'page', id: 'p1', properties: { Name: { type: 'title', title: [{ plain_text: 'Team notes' }] } } },
      { object: 'database', id: 'd1', title: [{ plain_text: 'Meetings' }] },
      { object: 'page', id: 'p2', archived: true, properties: {} },
    ] } }]);
    const t = await notionTargets(s.http, 'nt');
    assert.deepEqual(t.map((x) => [x.id, x.name, x.meta?.targetKind]), [['page:p1', 'Team notes', 'page'], ['database:d1', 'Meetings', 'database']]);
    assert.equal(s.sent[0].headers['notion-version'], NOTION_VERSION);
  });
  await check('notion blocks: linked heading with the marker, to-dos, limits', () => {
    const b = notionBlocks({ summary: 'x'.repeat(4500), decisions: [{ text: 'Ship' }], actions: [item, { ...item, id: 'a2', done: true }] }, ref, '#cue-abc') as Array<Record<string, Record<string, unknown>>>;
    const h = b[0].heading_2 as { rich_text: Array<{ text: { link: { url: string } } }> };
    assert.equal(h.rich_text[0].text.link.url, `${ref.link}#cue-abc`);
    assert.equal(b.filter((x) => x.type as unknown === 'paragraph').length, 4);
    const todos = b.filter((x) => x.type as unknown === 'to_do').map((x) => x.to_do.checked);
    assert.deepEqual(todos, [false, true]);
    assert.ok(b.length <= 100);
  });
  const marked = { type: 'heading_2', heading_2: { rich_text: [{ text: { content: 'Recap', link: { url: `${ref.link}#cue-abc` } } }] } };
  await check('notion page lookup: finds the marker on a later page; too long a page is "could not check"', async () => {
    const s = stubHttp([{ status: 200, json: { results: [{ type: 'paragraph', paragraph: { rich_text: [] } }], has_more: true, next_cursor: 'c2' } }, { status: 200, json: { results: [marked], has_more: false } }]);
    assert.deepEqual(await findOnPage(s.http, 'nt', 'p1', '#cue-abc'), { found: true, complete: true });
    assert.match(s.sent[1].url, /start_cursor=c2/);
    const long = stubHttp(Array.from({ length: SCAN_PAGES }, () => ({ status: 200, json: { results: [], has_more: true, next_cursor: 'n' } })));
    assert.deepEqual(await findOnPage(long.http, 'nt', 'p1', '#cue-abc'), { found: false, complete: false });
  });
  await check('notion append to a page; a database row uses its title property; the row lookup checks the bot', async () => {
    const s = stubHttp([{ status: 200, json: { results: [] } }]);
    const r = await appendToPage(s.http, 'nt', 'p-1', [{ x: 1 }]);
    assert.equal(s.sent[0].method, 'PATCH');
    assert.equal(r.url, 'https://www.notion.so/p1');
    const db = { status: 200, json: { properties: { Topic: { type: 'title' } } } };
    const c = stubHttp([db, { status: 200, json: { id: 'r1', url: 'https://www.notion.so/r1' } }]);
    await createRow(c.http, 'nt', 'd1', 'Weekly sync · Tuesday', []);
    const body = JSON.parse(c.sent[1].body);
    assert.equal(body.parent.database_id, 'd1');
    assert.equal(body.properties.Topic.title[0].text.content, 'Weekly sync · Tuesday');
    const q = stubHttp([db, { status: 200, json: { results: [{ id: 'x', created_by: { id: 'someone' } }, { id: 'r1', url: 'https://www.notion.so/r1', created_by: { id: 'bot1' } }] } }]);
    assert.equal((await findInDatabase(q.http, 'nt', 'd1', 'T', new Date(NOW), 'bot1'))?.url, 'https://www.notion.so/r1');
    assert.equal(JSON.parse(q.sent[1].body).filter.and[0].property, 'Topic');
  });
}

async function calendarChecks(): Promise<void> {
  await check('calendar authorize: incremental consent, offline, PKCE, calendar.events only', () => {
    const u = new URL(calendarAuthUrl({ creds, redirectUri: 'https://api.test/cb', state: 's', challenge: 'ch' }));
    assert.equal(u.searchParams.get('include_granted_scopes'), 'true');
    assert.equal(u.searchParams.get('access_type'), 'offline');
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(u.searchParams.get('scope'), `openid email ${EVENTS_SCOPE}`);
  });
  await check('calendar exchange refuses a grant without calendar.events; refresh keeps the refresh token', async () => {
    await rejects(calendarExchange(stubHttp([{ status: 200, json: { access_token: 'a', scope: 'openid email' } }]).http, { creds, code: 'c', redirectUri: 'x', verifier: 'v' }), 'fatal');
    const s = stubHttp([{ status: 200, json: { access_token: 'a', refresh_token: 'r', expires_in: 3599, scope: `openid ${EVENTS_SCOPE}` } }]);
    await calendarExchange(s.http, { creds, code: 'c', redirectUri: 'x', verifier: 'v' });
    assert.equal(s.sent[0].url, GOOGLE_TOKEN_URL);
    assert.equal((await calendarRefresh(stubHttp([{ status: 200, json: { access_token: 'b', expires_in: 3599 } }]).http, creds, 'r')).refreshToken, 'r');
  });
  await check('event id: fixed per action, Google base32hex', () => {
    assert.equal(eventIdFor('665f'), eventIdFor('665f'));
    assert.notEqual(eventIdFor('665f'), eventIdFor('6660'));
    assert.match(eventIdFor('665f'), /^[a-v0-9]{5,1024}$/);
  });
  const ev = { id: 'cueabc', title: 'Weekly sync', description: 'Agenda', start: new Date(NOW), minutes: 30, timeZone: 'Europe/Berlin', attendees: ['sam@example.test'] };
  await check('calendar insert: tentative, no invites sent, attendees; a duplicate reads the event back', async () => {
    const s = stubHttp([{ status: 409, json: { error: { message: 'duplicate' } } }, { status: 200, json: { id: 'cueabc', htmlLink: 'https://calendar.google.com/event?eid=x' } }]);
    const e = await insertEvent(s.http, 'at', ev);
    assert.equal(e.url, 'https://calendar.google.com/event?eid=x');
    assert.match(s.sent[0].url, /\/calendars\/primary\/events\?sendUpdates=none$/);
    const body = JSON.parse(s.sent[0].body);
    assert.deepEqual([body.id, body.status, body.attendees, body.end.dateTime], ['cueabc', 'tentative', [{ email: 'sam@example.test' }], new Date(NOW + 30 * 60_000).toISOString()]);
    assert.match(s.sent[1].url, /\/events\/cueabc$/);
  });
  await check('calendar errors: rate limit transient, other 403 reconnect, 401 auth', async () => {
    await rejects(insertEvent(stubHttp([{ status: 403, json: { error: { errors: [{ reason: 'rateLimitExceeded' }] } } }]).http, 'at', ev), 'transient');
    await rejects(insertEvent(stubHttp([{ status: 403, json: { error: { errors: [{ reason: 'insufficientPermissions' }] } } }]).http, 'at', ev), 'reconnect');
    await rejects(insertEvent(stubHttp([{ status: 401, json: {} }]).http, 'at', ev), 'auth');
  });
  await check('next slot: a week on, quarter hour, future, length clamped', () => {
    const a = nextSlot(new Date(Date.UTC(2026, 10, 24, 10, 2)), new Date(Date.UTC(2026, 10, 24, 10, 49)), Date.UTC(2026, 10, 25));
    assert.deepEqual([a.start.toISOString(), a.minutes], ['2026-12-01T10:00:00.000Z', 45]);
    const b = nextSlot(new Date(Date.UTC(2026, 9, 1, 9)), undefined, NOW);
    assert.ok(b.start.getTime() > NOW && b.minutes === 30);
    assert.equal(nextSlot(new Date(NOW), new Date(NOW + 5 * 3600_000), NOW).minutes, 120);
    assert.equal(whenLabel(new Date('2026-12-08T09:00:00Z'), 'Europe/Berlin'), 'Tue, Dec 8, 10:00 AM');
    assert.match(whenLabel(new Date('2026-12-08T09:00:00Z'), 'Not/AZone'), /UTC$/);
  });
}

const ready = Object.fromEntries(CONNECTOR_TOOLS.map((t) => [t, 'ready'])) as ProposalInput['toolStates'];
function input(over: Partial<ProposalInput> = {}): ProposalInput {
  return { notes: { summary: 'S', decisions: [], actions: [item] }, host: true, conns: [], records: [], followUp: { recipients: 0 }, toolStates: ready, ...over };
}

async function ruleChecks(): Promise<void> {
  await check('every tool has connect, exchange and profile; keys for Notion and Calendar parse', () => {
    for (const t of CONNECTOR_TOOLS) assert.ok(['authUrl', 'exchange', 'profile'].every((k) => typeof PROVIDERS[t][k as 'authUrl'] === 'function'), t);
    assert.deepEqual(parseKey(actionKey('recap', 'notion')), { kind: 'recap', tool: 'notion' });
    assert.deepEqual(parseKey(actionKey('event', 'google-calendar')), { kind: 'event', tool: 'google-calendar' });
    assert.deepEqual(parseKey(actionKey('task', 'jira', 'a1')), { kind: 'task', tool: 'jira', itemId: 'a1' });
    assert.equal(refOf('x'), refOf('x'));
    assert.notEqual(refOf('x'), refOf('y'));
  });
  await check('the task tool connected last gets the rows; Asana says task', () => {
    const conns = [
      { tool: 'linear' as const, status: 'connected' as const, connectedAt: new Date(NOW - 1000) },
      { tool: 'asana' as const, status: 'connected' as const, connectedAt: new Date(NOW), target: { id: 'proj:p1', name: 'Launch (Acme)' } },
    ];
    const { proposals } = buildProposals(input({ conns, host: false }));
    assert.deepEqual(proposals.map((p) => p.key), ['task:asana:a1']);
    assert.equal(proposals[0].detail, 'New Asana task in Launch (Acme), for Sam, due Fri, Dec 4');
  });
  await check('a lost task tool asks to reconnect it, not to connect another', () => {
    const { needs } = buildProposals(input({ conns: [{ tool: 'jira', status: 'reconnect' }], host: false }));
    assert.deepEqual(needs.map((n) => [n.tool, n.state]), [['jira', 'reconnect']]);
  });
  const nextEvent = { title: 'Weekly sync', when: 'Tue, Dec 8, 10:00 AM', minutes: 30, invitees: 2 };
  await check('host: Notion recap and calendar draft; readers get neither', () => {
    const conns = [
      { tool: 'notion' as const, status: 'connected' as const, target: { id: 'page:p1', name: 'Team notes' } },
      { tool: 'google-calendar' as const, status: 'connected' as const, target: { id: 'primary', name: 'Primary calendar' } },
    ];
    const host = buildProposals(input({ conns, nextEvent }));
    assert.deepEqual(host.proposals.map((p) => p.key), ['recap:notion', 'event:google-calendar']);
    assert.equal(host.proposals[0].title, 'Add the recap to Team notes');
    assert.equal(host.proposals[1].detail, 'Tentative, Tue, Dec 8, 10:00 AM, 30 min. 2 invitees from this meeting, no invites sent');
    assert.equal(host.proposals[1].editable, true);
    assert.ok(!host.needs.some((n) => n.tool === 'slack'), 'a connected recap tool replaces the Slack connect line');
    assert.deepEqual(buildProposals(input({ conns, nextEvent, host: false })).proposals.map((p) => p.key), []);
  });
  await check('calendar: a connect line only when set up on this server', () => {
    assert.ok(buildProposals(input()).needs.some((n) => n.tool === 'google-calendar' && n.state === 'connect'));
    const off = buildProposals(input({ toolStates: { ...ready, 'google-calendar': 'not-set-up' } }));
    assert.ok(!off.needs.some((n) => n.tool === 'google-calendar'));
  });
  await check('workspace policy per tool: old policies keep every tool on; a patch can turn Jira off', () => {
    const p = policyOf({ tools: { linear: false } });
    assert.deepEqual([p.tools.linear, p.tools.jira, p.tools['google-calendar']], [false, true, true]);
    const next = readPolicyPatch({ tools: { jira: false } }, p);
    assert.ok(typeof next === 'object' && next.tools.jira === false && !toolAllowed(next, 'jira') && toolAllowed(next, 'asana'));
    assert.equal(typeof readPolicyPatch({ tools: { trello: true } }, p), 'string');
  });
}

async function main(): Promise<void> {
  await jiraChecks();
  await asanaChecks();
  await notionChecks();
  await calendarChecks();
  await ruleChecks();
  done();
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
