// Standalone check for the meeting agent's connectors, with stubbed fetch (no network, no database).
//
//   run (from backend/):  npx tsx src/services/connectors/__checks__/connectors.check.ts
//
// Asserts: Linear's authorize address carries PKCE S256, state, read,write and
// prompt=consent; Slack's asks only incoming-webhook; the Linear code exchange
// sends the verifier and reads expiry and refresh; Slack's keeps the webhook
// and channel and refuses a non-Slack webhook address; an ok:false answer is a
// refusal; a dead grant means reconnect; revoke posts the token; issue ids are
// fixed per action and UUID v4-shaped; issueCreate sends Cue's id and due date;
// a refused create that already exists returns the existing issue (no second
// one); auth and rate-limit answers map to auth and transient; Slack post
// errors map to reconnect, transient and fatal; tool states (ready, not set
// up, not built); keys parse and round-trip; the return path allows only
// Settings or a meeting; proposals (connect line, a task per open item,
// host-only recap and follow-up, records kept, skipped orphans hidden);
// Slack text is escaped and split under 3000 characters.

import assert from 'node:assert/strict';
import { authUrl, exchangeCode, refreshLinear, revokeGrant, LINEAR_REVOKE_URL, LINEAR_TOKEN_URL, SLACK_REVOKE_URL, SLACK_TOKEN_URL } from '../oauth';
import { createIssue, issueIdFor, LINEAR_API_URL, linearProfile } from '../linearApi';
import { channelLink, postToWebhook } from '../slackApi';
import { toolState, type ConnectorConfig } from '../config';
import { actionKey, parseKey } from '../catalogue';
import { buildProposals, checkTitle, type ProposalInput } from '../proposals';
import { issueDescription, recapMessage, recapText, slackEscape } from '../messages';
import { backPath } from '../connections';
import { ConnectorError } from '../types';
import { check, done, stubHttp } from '../../social/__checks__/stub';

const creds = { clientId: 'cid', clientSecret: 'csecret' };
const NOW = Date.UTC(2026, 10, 30, 12);
const HOOK = 'https://hooks.slack.com/services/T1/B1/xyz';

const rejects = async (p: Promise<unknown>, kind: string): Promise<void> => {
  await assert.rejects(p, (e: unknown) => e instanceof ConnectorError && e.kind === kind);
};

async function oauthChecks(): Promise<void> {
  await check('linear authorize address', () => {
    const u = new URL(authUrl('linear', { creds, redirectUri: 'https://api.test/api/connectors/oauth/linear/callback', state: 'st8', challenge: 'ch' }));
    assert.equal(u.origin + u.pathname, 'https://linear.app/oauth/authorize');
    for (const [k, v] of [['client_id', 'cid'], ['state', 'st8'], ['scope', 'read,write'], ['code_challenge', 'ch'], ['code_challenge_method', 'S256'], ['prompt', 'consent'], ['response_type', 'code']]) assert.equal(u.searchParams.get(k), v);
  });
  await check('slack authorize asks only for incoming-webhook', () => {
    const u = new URL(authUrl('slack', { creds, redirectUri: 'https://api.test/cb', state: 's' }));
    assert.equal(u.origin + u.pathname, 'https://slack.com/oauth/v2/authorize');
    assert.equal(u.searchParams.get('scope'), 'incoming-webhook');
    assert.equal(u.searchParams.get('code_challenge'), null);
  });
  await check('linear exchange sends the verifier, reads expiry and refresh', async () => {
    const s = stubHttp([{ status: 200, json: { access_token: 'at', refresh_token: 'rt', expires_in: 86399, scope: 'read write' } }]);
    const g = await exchangeCode(s.http, 'linear', { creds, code: 'c1', redirectUri: 'https://api.test/cb', verifier: 'v1', now: NOW });
    assert.equal(s.sent[0].url, LINEAR_TOKEN_URL);
    const form = new URLSearchParams(s.sent[0].body);
    assert.equal(form.get('code_verifier'), 'v1');
    assert.equal(form.get('grant_type'), 'authorization_code');
    assert.equal(g.refreshToken, 'rt');
    assert.equal(g.expiresAt?.getTime(), NOW + 86399_000);
    assert.deepEqual(g.scopes, ['read', 'write']);
  });
  await check('slack exchange keeps the webhook and channel', async () => {
    const s = stubHttp([{ status: 200, json: { ok: true, access_token: 'xoxb', scope: 'incoming-webhook', team: { id: 'T1', name: 'Acme' }, incoming_webhook: { url: HOOK, channel: '#team', channel_id: 'C1' } } }]);
    const g = await exchangeCode(s.http, 'slack', { creds, code: 'c', redirectUri: 'https://api.test/cb' });
    assert.equal(s.sent[0].url, SLACK_TOKEN_URL);
    assert.deepEqual(g.webhook, { url: HOOK, channelId: 'C1', channel: '#team' });
    assert.deepEqual(g.team, { id: 'T1', name: 'Acme' });
  });
  await check('slack refusals: ok:false, a foreign webhook address', async () => {
    await rejects(exchangeCode(stubHttp([{ status: 200, json: { ok: false, error: 'invalid_code' } }]).http, 'slack', { creds, code: 'c', redirectUri: 'x' }), 'fatal');
    const evil = { ok: true, access_token: 'x', incoming_webhook: { url: 'https://evil.test/hook', channel_id: 'C' } };
    await rejects(exchangeCode(stubHttp([{ status: 200, json: evil }]).http, 'slack', { creds, code: 'c', redirectUri: 'x' }), 'fatal');
  });
  await check('dead refresh means reconnect; a 503 is transient; refresh keeps the old refresh token', async () => {
    await rejects(refreshLinear(stubHttp([{ status: 400, json: { error: 'invalid_grant' } }]).http, creds, 'rt'), 'reconnect');
    await rejects(refreshLinear(stubHttp([{ status: 503, json: {} }]).http, creds, 'rt'), 'transient');
    const g = await refreshLinear(stubHttp([{ status: 200, json: { access_token: 'new', expires_in: 100 } }]).http, creds, 'old-rt');
    assert.equal(g.refreshToken, 'old-rt');
  });
  await check('revoke posts the token to each tool', async () => {
    const s = stubHttp([{ status: 200, json: {} }, { status: 200, json: { ok: true, revoked: true } }, new Error('down')]);
    assert.equal(await revokeGrant(s.http, 'linear', 'tok'), true);
    assert.equal(await revokeGrant(s.http, 'slack', 'xoxb'), true);
    assert.equal(await revokeGrant(s.http, 'slack', 'xoxb'), false);
    assert.equal(s.sent[0].url, LINEAR_REVOKE_URL);
    assert.equal(new URLSearchParams(s.sent[0].body).get('token'), 'tok');
    assert.equal(s.sent[1].url, SLACK_REVOKE_URL);
    assert.equal(s.sent[1].headers.authorization, 'Bearer xoxb');
  });
}

async function linearChecks(): Promise<void> {
  await check('issue id: fixed per action, UUID v4 shape, different across actions', () => {
    const a = issueIdFor('665f1c2e9b1e8a0012345678');
    assert.equal(a, issueIdFor('665f1c2e9b1e8a0012345678'));
    assert.notEqual(a, issueIdFor('665f1c2e9b1e8a0012345679'));
    assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  await check('issueCreate sends Cue\'s id, team, title and due date with a Bearer token', async () => {
    const s = stubHttp([{ status: 200, json: { data: { issueCreate: { success: true, issue: { id: 'u1', identifier: 'ENG-7', url: 'https://linear.app/acme/issue/ENG-7', title: 'Send budget' } } } } }]);
    const issue = await createIssue(s.http, 'tok', { id: 'u1', teamId: 't1', title: 'Send budget', description: 'd', dueDate: '2026-12-04' });
    assert.equal(issue.identifier, 'ENG-7');
    assert.equal(s.sent[0].url, LINEAR_API_URL);
    assert.equal(s.sent[0].headers.authorization, 'Bearer tok');
    const sent = JSON.parse(s.sent[0].body) as { variables: { input: Record<string, unknown> } };
    assert.deepEqual(sent.variables.input, { id: 'u1', teamId: 't1', title: 'Send budget', description: 'd', dueDate: '2026-12-04' });
  });
  await check('a create refused because it exists returns that issue, no second create', async () => {
    const s = stubHttp([
      { status: 200, json: { errors: [{ message: 'Entity already exists', extensions: { code: 'INVALID_INPUT' } }] } },
      { status: 200, json: { data: { issue: { id: 'u1', identifier: 'ENG-7', url: 'https://linear.app/x/ENG-7', title: 'T' } } } },
    ]);
    const issue = await createIssue(s.http, 'tok', { id: 'u1', teamId: 't1', title: 'T', description: '' });
    assert.equal(issue.identifier, 'ENG-7');
    assert.equal(s.sent.length, 2);
    assert.match(s.sent[1].body, /issue\(id: \$id\)/);
  });
  await check('a refused create that is not there stays refused', async () => {
    const s = stubHttp([{ status: 200, json: { errors: [{ message: 'Team not found' }] } }, { status: 200, json: { data: { issue: null } } }]);
    await rejects(createIssue(s.http, 'tok', { id: 'u1', teamId: 'bad', title: 'T', description: '' }), 'fatal');
  });
  await check('linear auth and rate-limit answers', async () => {
    await rejects(createIssue(stubHttp([{ status: 400, json: { errors: [{ message: 'auth', extensions: { code: 'AUTHENTICATION_ERROR' } }] } }]).http, 't', { id: 'u', teamId: 't', title: 'T', description: '' }), 'auth');
    await rejects(createIssue(stubHttp([{ status: 400, json: { errors: [{ message: 'slow', extensions: { code: 'RATELIMITED' } }] } }]).http, 't', { id: 'u', teamId: 't', title: 'T', description: '' }), 'transient');
    await rejects(createIssue(stubHttp([new Error('offline')]).http, 't', { id: 'u', teamId: 't', title: 'T', description: '' }), 'transient');
  });
  await check('linear profile: name with workspace, first team as target', async () => {
    const s = stubHttp([{ status: 200, json: { data: { viewer: { id: 'v1', name: 'Riya' }, organization: { name: 'Acme', urlKey: 'acme' }, teams: { nodes: [{ id: 't1', name: 'Engineering', key: 'ENG' }] } } } }]);
    const p = await linearProfile(s.http, 'tok');
    assert.equal(p.accountName, 'Riya (Acme)');
    assert.deepEqual(p.target, { id: 't1', name: 'Engineering' });
  });
}

async function slackChecks(): Promise<void> {
  await check('slack post: 200 ok; gone channel means reconnect; 5xx transient; other refusals fatal', async () => {
    const s = stubHttp([{ status: 200 }]);
    await postToWebhook(s.http, HOOK, { text: 't', blocks: [] });
    assert.equal(JSON.parse(s.sent[0].body).text, 't');
    await rejects(postToWebhook(stubHttp([{ status: 404, json: 'no_service' }]).http, HOOK, { text: 't', blocks: [] }), 'reconnect');
    await rejects(postToWebhook(stubHttp([{ status: 500 }]).http, HOOK, { text: 't', blocks: [] }), 'transient');
    await rejects(postToWebhook(stubHttp([{ status: 400, json: 'invalid_blocks' }]).http, HOOK, { text: 't', blocks: [] }), 'fatal');
    await rejects(postToWebhook(stubHttp([]).http, 'https://evil.test/x', { text: 't', blocks: [] }), 'reconnect');
  });
  await check('channel link', () => {
    assert.equal(channelLink('T1', 'C1'), 'https://slack.com/app_redirect?channel=C1&team=T1');
  });
}

const cfgWith = (linear: boolean, slack: boolean): ConnectorConfig => ({
  creds: { linear: linear ? creds : { clientId: '', clientSecret: '' }, slack: slack ? creds : { clientId: '', clientSecret: '' } }, publicApiUrl: '', frontendUrl: 'https://app.test',
});

function input(over: Partial<ProposalInput> = {}): ProposalInput {
  return {
    notes: {
      summary: 'Budget agreed.', decisions: [{ text: 'Ship Friday' }],
      actions: [{ id: 'a1', text: 'Send the budget', owner: 'Sam', due: '2026-12-04', done: false }, { id: 'a2', text: 'Book room', done: true }],
    },
    host: true, conns: [], records: [], followUp: { recipients: 2 },
    toolStates: { linear: 'ready', slack: 'ready', jira: 'not-built', asana: 'not-built', notion: 'not-built', 'google-calendar': 'not-built' },
    ...over,
  };
}

async function ruleChecks(): Promise<void> {
  await check('tool states', () => {
    assert.equal(toolState(cfgWith(true, false), 'linear'), 'ready');
    assert.equal(toolState(cfgWith(true, false), 'slack'), 'not-set-up');
    assert.equal(toolState(cfgWith(true, true), 'jira'), 'not-set-up');
    assert.equal(toolState({ ...cfgWith(true, true), creds: { jira: creds } }, 'jira'), 'ready');
  });
  await check('keys parse and round-trip; junk refused', () => {
    assert.deepEqual(parseKey(actionKey('task', 'linear', 'a-l1-0')), { kind: 'task', tool: 'linear', itemId: 'a-l1-0' });
    assert.deepEqual(parseKey(actionKey('recap', 'slack')), { kind: 'recap', tool: 'slack' });
    for (const bad of ['task:linear', 'recap:slack:x', 'task:evil:a', 'nope', 'followup:cue:1']) assert.equal(parseKey(bad), null, bad);
  });
  await check('return path: Settings or one meeting only', () => {
    assert.equal(backPath('meeting:665f1c2e9b1e8a0012345678'), '/dashboard/library/meeting/665f1c2e9b1e8a0012345678');
    for (const bad of ['https://evil.test', '//evil.test', 'meeting:../x', undefined, 5]) assert.equal(backPath(bad), '/dashboard/settings?s=tools');
  });
  await check('nothing connected: connect lines, no dead task rows, follow-up still offered', () => {
    const { proposals, needs } = buildProposals(input());
    assert.deepEqual(needs.map((n) => [n.tool, n.state]), [['linear', 'connect'], ['slack', 'connect']]);
    assert.deepEqual(proposals.map((p) => p.key), ['followup:cue']);
  });
  await check('not set up says so; reconnect says so', () => {
    const { needs } = buildProposals(input({ toolStates: { ...input().toolStates, linear: 'not-set-up' }, conns: [{ tool: 'slack', status: 'reconnect' }] }));
    assert.deepEqual(needs.map((n) => [n.tool, n.state]), [['linear', 'not-set-up'], ['slack', 'reconnect']]);
  });
  await check('connected: a task per open item, recap and follow-up for the host', () => {
    const conns = [{ tool: 'linear' as const, status: 'connected' as const, target: { id: 't1', name: 'Engineering' } }, { tool: 'slack' as const, status: 'connected' as const, target: { id: 'C1', name: '#team' } }];
    const { proposals, needs } = buildProposals(input({ conns }));
    assert.equal(needs.length, 0);
    assert.deepEqual(proposals.map((p) => p.key), ['task:linear:a1', 'recap:slack', 'followup:cue']);
    assert.equal(proposals[0].detail, 'New Linear issue in Engineering, for Sam, due Fri, Dec 4');
    assert.equal(proposals[1].title, 'Post the recap to #team');
    const reader = buildProposals(input({ conns, host: false }));
    assert.deepEqual(reader.proposals.map((p) => p.key), ['task:linear:a1']);
  });
  await check('records win over proposals and survive the item being edited away; skipped orphans hidden', () => {
    const conns = [{ tool: 'linear' as const, status: 'connected' as const }];
    const records = [
      { key: 'task:linear:a1', kind: 'task' as const, tool: 'linear', itemId: 'a1', title: 'Send the budget', status: 'done' as const, how: 'manual' as const, result: { url: 'https://linear.app/x/ENG-7', label: 'ENG-7' } },
      { key: 'task:linear:gone', kind: 'task' as const, tool: 'linear', itemId: 'gone', title: 'Old', status: 'done' as const, how: 'autopilot' as const },
      { key: 'task:linear:gone2', kind: 'task' as const, tool: 'linear', itemId: 'gone2', title: 'Old2', status: 'skipped' as const, how: 'manual' as const },
    ];
    const { proposals } = buildProposals(input({ conns, records, followUp: { recipients: 0, sentAt: new Date(NOW) } }));
    assert.equal(proposals[0].state, 'done');
    assert.equal(proposals[0].result?.label, 'ENG-7');
    assert.ok(proposals.some((p) => p.key === 'task:linear:gone' && p.detail === 'Done by autopilot'));
    assert.ok(!proposals.some((p) => p.key === 'task:linear:gone2'));
    assert.equal(proposals.find((p) => p.key === 'followup:cue')?.state, 'done');
  });
  await check('titles', () => {
    assert.deepEqual(checkTitle(undefined, 'x'), { title: 'x' });
    assert.deepEqual(checkTitle('  a   b ', 'x'), { title: 'a b' });
    assert.equal(typeof checkTitle('   ', 'x'), 'string');
    assert.equal(typeof checkTitle('y'.repeat(251), 'x'), 'string');
    assert.equal(typeof checkTitle(5, 'x'), 'string');
  });
  await check('messages: escaped, linked, split under Slack\'s limit', () => {
    const ref = { name: 'Q4 <plan> & co', day: 'Monday, November 30', link: 'https://app.test/dashboard/library/meeting/1' };
    assert.equal(slackEscape('<a&b>'), '&lt;a&amp;b&gt;');
    const text = recapText(input().notes, ref);
    assert.match(text, /\*Q4 &lt;plan&gt; &amp; co\*/);
    assert.match(text, /Send the budget \(Sam, due Fri, Dec 4\)/);
    assert.match(text, /Book room \(done\)/);
    assert.match(text, /<https:\/\/app\.test\/dashboard\/library\/meeting\/1\|Open the meeting in Cue>$/);
    const long = recapMessage({ summary: 'word '.repeat(2000), decisions: [], actions: [] }, ref);
    assert.ok(long.blocks.length >= 1);
    for (const b of long.blocks as Array<{ text: { text: string } }>) assert.ok(b.text.text.length <= 3000);
    const d = issueDescription({ id: 'a1', text: 'x', owner: 'Sam', due: '2026-12-04', dueText: 'by Friday', done: false }, ref);
    assert.match(d, /Owner: Sam\nDue: Fri, Dec 4 \(said "by Friday"\)/);
  });
}

async function main(): Promise<void> {
  await oauthChecks();
  await linearChecks();
  await slackChecks();
  await ruleChecks();
  done();
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
