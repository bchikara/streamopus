import mongoose from 'mongoose';
import { AgentAction, type IAgentAction } from '../../models/AgentAction';
import { logger } from '../../utils/logger';
import { open } from '../../utils/secretBox';
import { sendFollowUp } from '../meetingFollowUp';
import { parseKey, TOOLS, toolName } from './catalogue';
import { connectorConfig, type ConnectorConfig } from './config';
import { agentView, followUpToSend, meetingRef, notesIn, type AgentMeeting } from './agentState';
import { connectionWithSecrets, fetchHttp, withToken } from './connections';
import { createIssue, issueIdFor } from './linearApi';
import { issueDescription, recapMessage } from './messages';
import { checkTitle, type Proposal } from './proposals';
import { channelLink, postToWebhook } from './slackApi';
import { logAgent } from './audit';
import { runAsana, runCalendar, runJira, runNotion, type Outcome, type RunCtx, type RunDeps } from './runners';
import { ConnectorError, RECONNECT_MESSAGE } from './types';
import { policyFor, toolAllowed } from '../meetingPolicy';
import { isMeetingCrew } from '../meetingReaders';
import { POLICY_MESSAGES } from '../../utils/meetingPolicy';
import { featureMessage } from '../../utils/billing/entitlement';
import { meetingAutomationOf } from '../billing/meetingSeats';

const AUTOPILOT_PLAN_LINE = featureMessage('autopilot');

/**
 * Runs one approved proposal, at most once. The row in AgentAction is the
 * claim: created 'running' (unique per meeting, person and key), or moved to
 * 'running' from 'failed'/'skipped' in one conditional update. A second
 * approve while it runs gets 'busy'; after it is done gets the result. A run
 * that crashed mid-way is taken over after 2 minutes: Linear and Google
 * Calendar safely (the issue or event id is fixed, so the same one is found
 * or made), Jira, Asana and Notion after looking for what the earlier attempt
 * made (runners.ts), Slack not (a webhook post cannot be checked), so it is
 * marked failed and the person is asked to look in Slack before trying again.
 */

export class AgentRefusal extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export type { RunDeps };
const defaultDeps = (): RunDeps => ({ http: fetchHttp, cfg: connectorConfig() });
const STALE_MS = 2 * 60_000;

type Row = IAgentAction & { _id: mongoose.Types.ObjectId };

async function claim(m: AgentMeeting, userId: string, p: Proposal, title: string, how: 'manual' | 'autopilot', now: number): Promise<{ row: Row } | { done: Proposal }> {
  const who = { meetingId: m._id, userId: new mongoose.Types.ObjectId(userId), key: p.key };
  const running = { status: 'running', title, how, startedAt: new Date(now), target: p.target, error: undefined };
  try {
    return { row: (await AgentAction.create({ ...who, ...running, kind: p.kind, tool: p.tool, itemId: p.itemId, attempts: 1 })) as Row };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  const retaken = await AgentAction.findOneAndUpdate({ ...who, status: { $in: ['failed', 'skipped'] } }, { $set: running, $unset: { error: 1 }, $inc: { attempts: 1 } }, { new: true });
  if (retaken) return { row: retaken as Row };
  const row = (await AgentAction.findOne(who)) as Row | null;
  if (!row) throw new AgentRefusal(409, 'busy', 'Try again in a moment.');
  if (row.status === 'done') return { done: { ...p, state: 'done', result: row.result, detail: 'Done', editable: false } };
  const stale = row.status === 'running' && (!row.startedAt || now - row.startedAt.getTime() > STALE_MS);
  if (!stale) throw new AgentRefusal(409, 'busy', 'This one is already running.');
  if (row.tool === 'slack') {
    await AgentAction.updateOne({ _id: row._id, status: 'running' }, { $set: { status: 'failed', error: 'Cue lost track of this post. Check Slack before trying again.', finishedAt: new Date(now) } });
    throw new AgentRefusal(409, 'check-first', 'Cue lost track of this post. Check Slack before trying again.');
  }
  const taken = await AgentAction.findOneAndUpdate({ _id: row._id, status: 'running', startedAt: row.startedAt }, { $set: running, $inc: { attempts: 1 } }, { new: true });
  if (!taken) throw new AgentRefusal(409, 'busy', 'This one is already running.');
  return { row: taken as Row };
}

async function runLinear({ m, userId, row, deps }: RunCtx): Promise<Outcome> {
  const conn = await connectionWithSecrets(userId, 'linear');
  if (!conn) throw new ConnectorError('reconnect', 'Linear is not connected. Connect it in Settings > Meeting tools.');
  const teamId = conn.target?.id;
  if (!teamId) throw new ConnectorError('fatal', 'Pick a Linear team in Settings > Meeting tools first.');
  const item = notesIn(m, userId, await isMeetingCrew(m, userId)).actions.find((a) => a.id === row.itemId);
  if (!item) throw new ConnectorError('fatal', 'That action item is no longer in the notes.');
  const ref = await meetingRef(m, deps.cfg);
  const id = row.externalId ?? issueIdFor(String(row._id));
  const issue = await withToken(conn, deps.http, (t) => createIssue(deps.http, t, { id, teamId, title: row.title, description: issueDescription(item, ref), dueDate: item.due }), deps.cfg);
  return { url: issue.url, label: issue.identifier || 'Linear issue', externalId: issue.id };
}

async function runSlack({ m, userId, deps }: RunCtx): Promise<Outcome> {
  const conn = await connectionWithSecrets(userId, 'slack');
  if (!conn?.webhookSealed) throw new ConnectorError('reconnect', 'Slack is not connected. Connect it in Settings > Meeting tools.');
  if (conn.status === 'reconnect') throw new ConnectorError('reconnect', conn.lastError || RECONNECT_MESSAGE);
  try {
    await postToWebhook(deps.http, open(conn.webhookSealed, 'platform-tokens'), recapMessage(notesIn(m, String(m.userId), true), await meetingRef(m, deps.cfg)));
  } catch (error) {
    if (error instanceof ConnectorError && error.kind === 'reconnect') {
      await conn.updateOne({ $set: { status: 'reconnect', lastError: error.message } });
      void logAgent({ userId, tool: 'slack', event: 'lost-access', detail: error.message });
    }
    throw error;
  }
  return { url: channelLink(conn.meta?.teamId, conn.target?.id), label: conn.target?.name ? `Posted in ${conn.target.name}` : 'Posted in Slack' };
}

async function runFollowUp({ m }: RunCtx): Promise<Outcome> {
  const body = await followUpToSend(m);
  if (!body.to.length) throw new ConnectorError('fatal', 'Nobody in this meeting can be emailed.');
  const { results } = await sendFollowUp(m, body);
  const sent = results.filter((r) => r.status === 'sent').length;
  if (!sent) throw new ConnectorError('transient', 'The email did not go to anyone. Try again in a moment.');
  return { url: '', label: `Emailed ${sent} ${sent === 1 ? 'person' : 'people'}` };
}

const RUNNERS: Record<string, (ctx: RunCtx) => Promise<Outcome>> = {
  'task:linear': runLinear, 'task:jira': runJira, 'task:asana': runAsana,
  'recap:slack': runSlack, 'recap:notion': runNotion, 'event:google-calendar': runCalendar, 'followup:cue': runFollowUp,
};

async function execute(m: AgentMeeting, userId: string, row: Row, deps: RunDeps, now: number): Promise<Outcome> {
  const run = RUNNERS[`${row.kind}:${row.tool}`];
  if (!run) throw new ConnectorError('fatal', `${toolName(row.tool as 'cue')} is not available yet.`);
  return run({ m, userId, row, deps, now });
}

function proposalFor(view: Proposal[], key: string): Proposal {
  const p = view.find((x) => x.key === key);
  if (!p) throw new AgentRefusal(404, 'not-proposed', 'That is no longer proposed for this meeting.');
  return p;
}

/** Approve (or autopilot) one proposal. Returns the proposal as it now stands. */
export async function approve(m: AgentMeeting, userId: string, host: boolean, key: string, body: { title?: unknown }, how: 'manual' | 'autopilot' = 'manual', deps: RunDeps = defaultDeps()): Promise<Proposal> {
  const parsed = parseKey(key);
  if (!parsed) throw new AgentRefusal(400, 'bad-key', 'Unknown action');
  if (!host && parsed.kind !== 'task') throw new AgentRefusal(403, 'host-only', 'Only the host can do this');
  // The meeting's workspace policy (utils/meetingPolicy.ts): a tool it does not allow never runs, and autopilot only where it is allowed.
  const { policy } = await policyFor(m);
  if (!toolAllowed(policy, parsed.tool)) throw new AgentRefusal(403, 'policy', POLICY_MESSAGES.toolOff(toolName(parsed.tool)));
  if (how === 'autopilot' && !policy.autopilot) throw new AgentRefusal(403, 'policy', 'An admin turned autopilot off for meetings in this workspace.');
  if (how === 'autopilot' && (parsed.tool === 'cue' || !TOOLS[parsed.tool].autopilot)) throw new AgentRefusal(403, 'approve-only', `${toolName(parsed.tool)} always waits for your approval.`);
  // The payer's plan (services/billing/meetingSeats.ts): a manual approve always may; autopilot only with the plan feature.
  if (how === 'autopilot' && (await meetingAutomationOf(m)) !== 'full') throw new AgentRefusal(402, 'plan-feature', AUTOPILOT_PLAN_LINE);
  const p = proposalFor((await agentView(m, userId, host, deps.cfg)).proposals, key);
  if (p.state === 'done') return p;
  // A row still 'running' goes on to claim(), which refuses it unless the run crashed (stale).
  const t = checkTitle(p.editable ? body.title : undefined, p.title);
  if (typeof t === 'string') throw new AgentRefusal(400, 'bad-title', t);
  const now = deps.now?.() ?? Date.now();
  const got = await claim(m, userId, p, t.title, how, now);
  if ('done' in got) return got.done;
  const { row } = got;
  void logAgent({ userId, tool: row.tool, event: how === 'autopilot' ? 'autopilot' : 'approved', meetingId: m._id, key, detail: row.title });
  try {
    const out = await execute(m, userId, row, deps, now);
    await AgentAction.updateOne({ _id: row._id }, { $set: { status: 'done', result: { url: out.url, label: out.label }, finishedAt: new Date(), ...(out.externalId ? { externalId: out.externalId } : {}) } });
    void logAgent({ userId, tool: row.tool, event: 'done', meetingId: m._id, key, detail: `${out.label}${out.url ? ` ${out.url}` : ''}` });
    return { ...p, title: row.title, state: 'done', how, result: { url: out.url, label: out.label }, detail: 'Done', editable: false };
  } catch (error) {
    const message = error instanceof ConnectorError ? error.message : 'That did not go through. Try again.';
    if (!(error instanceof ConnectorError)) logger.error('Agent action failed', { key, error: (error as Error).message });
    await AgentAction.updateOne({ _id: row._id }, { $set: { status: 'failed', error: message, finishedAt: new Date() } });
    void logAgent({ userId, tool: row.tool, event: 'failed', meetingId: m._id, key, detail: message });
    return { ...p, title: row.title, state: 'failed', how, error: message, detail: message, editable: p.kind === 'task' };
  }
}

/** Skip a proposal (it leaves the list), or bring a skipped one back. */
export async function setSkipped(m: AgentMeeting, userId: string, host: boolean, key: string, skip: boolean, cfg: ConnectorConfig = connectorConfig()): Promise<void> {
  const parsed = parseKey(key);
  if (!parsed) throw new AgentRefusal(400, 'bad-key', 'Unknown action');
  if (!host && parsed.kind !== 'task') throw new AgentRefusal(403, 'host-only', 'Only the host can do this');
  const who = { meetingId: m._id, userId: new mongoose.Types.ObjectId(userId), key };
  if (!skip) {
    await AgentAction.deleteOne({ ...who, status: 'skipped' });
    void logAgent({ userId, tool: parsed.tool, event: 'undo-skip', meetingId: m._id, key });
    return;
  }
  const p = proposalFor((await agentView(m, userId, host, cfg)).proposals, key);
  if (p.state === 'done' || p.state === 'running') throw new AgentRefusal(409, 'not-skippable', 'This one already ran.');
  await AgentAction.findOneAndUpdate(who, { $set: { status: 'skipped', kind: parsed.kind, tool: parsed.tool, itemId: parsed.itemId, title: p.title, finishedAt: new Date() } }, { upsert: true, setDefaultsOnInsert: true });
  void logAgent({ userId, tool: parsed.tool, event: 'skipped', meetingId: m._id, key, detail: p.title });
}
