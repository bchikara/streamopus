import mongoose from 'mongoose';
import { SlackAlert, SLACK_EVENTS, type SlackEvent } from '../models/SlackAlert';
import { Connection } from '../models/Connection';
import { open, seal } from '../utils/secretBox';
import { logger } from '../utils/logger';
import { can } from '../utils/workspaceRoles';
import { loadWorkspace, workspaceRole } from './workspaceAccess';
import { recordActivity } from './activity';
import { appUrl } from './email/links';
import { postToWebhook } from './connectors/slackApi';
import { ConnectorError, type Http } from './connectors/types';

/**
 * Workspace Slack alerts for collaboration (Linear's and Filestage's Slack
 * notifications: one channel per workspace, a line per event with a link
 * back, nothing private in the message). Comments, @mentions, approval
 * requests and decisions post "who did what on which work" and a link; never
 * comment text, notes or transcript words (anyone in the channel reads it).
 *
 * Set by owners and admins, from their own Slack connection in Settings >
 * Meeting tools (reused: that connection is an incoming webhook to the
 * channel they picked on Slack's page) or by pasting an incoming-webhook
 * address (https://hooks.slack.com/services/... only, so the server never
 * posts anywhere else). Posting never throws into the caller; 5 refusals in a
 * row turn it off with the reason shown in Settings.
 */

type Id = mongoose.Types.ObjectId;
const MAX_FAILURES = 5;
const HOOK = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/-]{10,200}$/;

export class SlackAlertError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
function fail(status: number, message: string): never { throw new SlackAlertError(status, message); }

let http: Http = (url, init) => fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(10_000) });
/** Checks only: answer Slack's calls from a fake. */
export function setSlackHttpForChecks(h: Http): void { http = h; }

export interface SlackAlertView { on: boolean; channel: string; source: 'connection' | 'webhook'; events: SlackEvent[]; lastError?: string; off?: boolean }

async function managed(userId: string, workspaceId: unknown): Promise<Id> {
  const ws = await loadWorkspace(workspaceId);
  const role = ws ? await workspaceRole(ws, userId) : null;
  if (!ws || !role) return fail(404, 'Workspace not found');
  if (!can(role, 'members')) return fail(403, 'Only the owner and admins can set Slack alerts.');
  return ws._id;
}

const view = (r: { channel: string; source: 'connection' | 'webhook'; events: SlackEvent[]; lastError?: string; offAt?: Date } | null): SlackAlertView | null =>
  r ? { on: !r.offAt, channel: r.channel, source: r.source, events: r.events, ...(r.lastError ? { lastError: r.lastError } : {}), ...(r.offAt ? { off: true } : {}) } : null;

export async function getSlackAlerts(userId: string, workspaceId: unknown): Promise<{ alerts: SlackAlertView | null; myConnection: string | null }> {
  const wsId = await managed(userId, workspaceId);
  const [row, mine] = await Promise.all([
    SlackAlert.findOne({ workspaceId: wsId }).lean<{ channel: string; source: 'connection' | 'webhook'; events: SlackEvent[]; lastError?: string; offAt?: Date }>(),
    Connection.findOne({ userId: new mongoose.Types.ObjectId(userId), tool: 'slack', status: 'connected' }).select('target accountName').lean<{ target?: { name: string }; accountName: string }>(),
  ]);
  return { alerts: view(row), myConnection: mine ? `${mine.target?.name ?? 'your channel'} (${mine.accountName})` : null };
}

const cleanEvents = (raw: unknown): SlackEvent[] => (Array.isArray(raw) ? [...new Set(raw.filter((e): e is SlackEvent => (SLACK_EVENTS as readonly unknown[]).includes(e)))] : [...SLACK_EVENTS]);

/** PUT {useMyConnection: true | webhookUrl, events?}: turn on or change. */
export async function setSlackAlerts(userId: string, workspaceId: unknown, body: { useMyConnection?: unknown; webhookUrl?: unknown; events?: unknown }): Promise<SlackAlertView | null> {
  const wsId = await managed(userId, workspaceId);
  let hook: string; let channel: string; let source: 'connection' | 'webhook';
  if (body.useMyConnection === true) {
    const conn = await Connection.findOne({ userId: new mongoose.Types.ObjectId(userId), tool: 'slack', status: 'connected' }).select('+webhookSealed target').lean<{ webhookSealed?: string; target?: { name: string } }>();
    if (!conn?.webhookSealed) return fail(409, 'Connect Slack first in Settings > Meeting tools, then pick it here.');
    hook = open(conn.webhookSealed, 'platform-tokens'); channel = conn.target?.name ?? 'your channel'; source = 'connection';
  } else if (typeof body.webhookUrl === 'string' && HOOK.test(body.webhookUrl.trim())) {
    hook = body.webhookUrl.trim(); channel = 'a channel'; source = 'webhook';
  } else if (body.webhookUrl === undefined && body.events !== undefined) {
    const changed = await SlackAlert.findOneAndUpdate({ workspaceId: wsId }, { $set: { events: cleanEvents(body.events) } }, { new: true }).lean();
    if (!changed) return fail(404, 'Turn Slack alerts on first.');
    return view(changed as never);
  } else {
    return fail(400, 'Paste a Slack incoming webhook address (https://hooks.slack.com/services/...), or use your Slack connection.');
  }
  const row = await SlackAlert.findOneAndUpdate({ workspaceId: wsId }, {
    $set: { webhookSealed: seal(hook, 'platform-tokens'), channel: channel.slice(0, 120), source, events: cleanEvents(body.events), setBy: new mongoose.Types.ObjectId(userId), failures: 0 },
    $unset: { lastError: 1, offAt: 1 },
  }, { upsert: true, new: true }).lean();
  void recordActivity({ actorId: userId, action: 'workspace.settings', target: { kind: 'workspace', id: wsId, name: 'Slack alerts' }, where: { workspaceId: wsId }, detail: `Slack alerts on (${channel})` });
  return view(row as never);
}

export async function removeSlackAlerts(userId: string, workspaceId: unknown): Promise<void> {
  const wsId = await managed(userId, workspaceId);
  await SlackAlert.deleteOne({ workspaceId: wsId });
  void recordActivity({ actorId: userId, action: 'workspace.settings', target: { kind: 'workspace', id: wsId, name: 'Slack alerts' }, where: { workspaceId: wsId }, detail: 'Slack alerts off' });
}

/** The message: who did what, where, and a link. Nothing someone wrote is ever included. */
export function slackMessage(line: string, link: string): { text: string; blocks: unknown[] } {
  const safe = line.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c] as string)).slice(0, 300);
  return { text: safe, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `${safe}\n<${link}|Open in Cue>` } }] };
}

/** Posts one event when the workspace has alerts on for it. Resolves always. */
export async function slackAlert(workspaceId: unknown, event: SlackEvent, line: string, path: string): Promise<boolean> {
  try {
    if (!workspaceId || !mongoose.Types.ObjectId.isValid(String(workspaceId))) return false;
    const row = await SlackAlert.findOne({ workspaceId, offAt: { $exists: false }, events: event }).select('+webhookSealed failures').lean<{ _id: Id; webhookSealed: string; failures: number }>();
    if (!row) return false;
    try {
      await postToWebhook(http, open(row.webhookSealed, 'platform-tokens'), slackMessage(line, appUrl(path)));
      if (row.failures) await SlackAlert.updateOne({ _id: row._id }, { $set: { failures: 0 }, $unset: { lastError: 1 } });
      return true;
    } catch (error) {
      const message = error instanceof ConnectorError ? error.message : 'Slack did not answer.';
      const off = row.failures + 1 >= MAX_FAILURES || (error instanceof ConnectorError && error.kind === 'reconnect');
      await SlackAlert.updateOne({ _id: row._id }, { $inc: { failures: 1 }, $set: { lastError: message.slice(0, 200), ...(off ? { offAt: new Date() } : {}) } });
      return false;
    }
  } catch (error) {
    logger.warn('Slack alert skipped', { error: (error as Error).message });
    return false;
  }
}

/** POST test: one line now, so the admin sees it land. */
export async function testSlackAlert(userId: string, workspaceId: unknown): Promise<boolean> {
  const wsId = await managed(userId, workspaceId);
  const row = await SlackAlert.findOne({ workspaceId: wsId }).select('events').lean<{ events: SlackEvent[] }>();
  if (!row) return fail(404, 'Turn Slack alerts on first.');
  await SlackAlert.updateOne({ workspaceId: wsId }, { $unset: { offAt: 1 }, $set: { failures: 0 } });
  const event = row.events[0] ?? 'comment';
  await SlackAlert.updateOne({ workspaceId: wsId }, { $addToSet: { events: event } });
  return slackAlert(wsId, event, 'Cue is connected: comments and approvals from this workspace will show up here.', '/dashboard');
}

/** The workspace was removed. */
export async function dropSlackAlertsOf(workspaceIds: unknown[]): Promise<void> {
  if (workspaceIds.length) await SlackAlert.deleteMany({ workspaceId: { $in: workspaceIds } });
}

/**
 * A comment, as Slack sees it (called by services/review/commentNotify.ts):
 * the author and the work's name, "mentioned" when it @mentions someone; the
 * comment's words are never posted. Reviewers' comments through a link count.
 */
export async function slackForComment(t: { projectId: unknown; title: string; ownerLink: string }, c: { author: { name: string }; mentions?: unknown[]; parentId?: unknown }): Promise<void> {
  const { Project } = await import('../models/Project');
  const { workspaceIdOfDoc } = await import('./activity');
  const show = await Project.findById(t.projectId).select('userId workspaceId').lean<{ userId?: Id; workspaceId?: Id }>();
  const wsId = show ? await workspaceIdOfDoc(show) : null;
  if (!wsId) return;
  const who = c.author.name || 'Someone';
  if ((c.mentions ?? []).length) await slackAlert(wsId, 'mention', `${who} mentioned someone in a comment on ${t.title}`, t.ownerLink);
  await slackAlert(wsId, 'comment', `${who} ${c.parentId ? 'replied to a comment' : 'commented'} on ${t.title}`, t.ownerLink);
}
