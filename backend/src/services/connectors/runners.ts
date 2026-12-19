import mongoose from 'mongoose';
import { AgentAction, type IAgentAction } from '../../models/AgentAction';
import { agendaDraft } from '../../utils/meetingDrafts';
import { draftInputOf } from '../meetingFollowUp';
import { TOOLS, type ConnectorTool } from './catalogue';
import type { ConnectorConfig } from './config';
import { meetingRef, nextEventOf, notesIn, type AgentMeeting } from './agentState';
import { connectionWithSecrets, withToken, type SealedConnection } from './connections';
import { createAsanaTask, findExternal } from './asanaApi';
import { eventIdFor, insertEvent } from './googleCalendarApi';
import { createJiraIssue, findByLabel } from './jiraApi';
import { jiraDescription, notionBlocks, notionTitle, plainDescription } from './messages';
import { appendToPage, createRow, findInDatabase, findOnPage } from './notionApi';
import { refOf } from './restCall';
import { isMeetingCrew } from '../meetingReaders';
import { ConnectorError, RECONNECT_MESSAGE, type Http } from './types';

/**
 * One approved action in Jira, Asana, Notion or Google Calendar, made at most
 * once (runAction.ts holds the claim). None of these takes an idempotency key
 * the way Linear takes an issue id, so each attempt notes `sentAt` on the row
 * just before the create leaves. A later attempt (Try again after a lost
 * answer, or a crashed run taken over) first looks for what the earlier one
 * may have made, by a reference fixed per row:
 *
 * - Jira: label `cue-<ref>`, found by a JQL search. Search lags writes by a
 *   few seconds, so within SETTLE_MS of the last send Cue waits instead of
 *   creating ("try again in a minute").
 * - Asana: `external.gid = cue-<ref>`, read directly (no lag).
 * - Notion: the recap heading's link ends with `#cue-<ref>`; on a page Cue
 *   reads the page's blocks (if the page is too long to read to the end, it
 *   asks the person to look first, like Slack); in a database it finds the
 *   row it made by title, its bot and the time. Also waits out SETTLE_MS.
 * - Google Calendar: the event id itself is fixed (`eventIdFor`), so a second
 *   insert answers "duplicate" and the event is read back.
 */

export const SETTLE_MS = 60_000;

type Row = IAgentAction & { _id: mongoose.Types.ObjectId };
export interface RunDeps { http: Http; cfg: ConnectorConfig; now?: () => number }
export interface RunCtx { m: AgentMeeting; userId: string; row: Row; deps: RunDeps; now: number }
export interface Outcome { url: string; label: string; externalId?: string }

async function connected(userId: string, tool: ConnectorTool): Promise<SealedConnection> {
  const conn = await connectionWithSecrets(userId, tool);
  const name = TOOLS[tool].name;
  if (!conn) throw new ConnectorError('reconnect', `${name} is not connected. Connect it in Settings > Meeting tools.`);
  if (conn.status === 'reconnect') throw new ConnectorError('reconnect', conn.lastError || RECONNECT_MESSAGE);
  return conn;
}

const pickFirst = (tool: ConnectorTool): ConnectorError => new ConnectorError('fatal', `Pick a ${TOOLS[tool].target.toLowerCase()} for ${TOOLS[tool].name} in Settings > Meeting tools first.`);

async function itemOf(ctx: RunCtx) {
  const item = notesIn(ctx.m, ctx.userId, await isMeetingCrew(ctx.m, ctx.userId)).actions.find((a) => a.id === ctx.row.itemId);
  if (!item) throw new ConnectorError('fatal', 'That action item is no longer in the notes.');
  return item;
}

async function markSent(ctx: RunCtx): Promise<void> {
  await AgentAction.updateOne({ _id: ctx.row._id }, { $set: { sentAt: new Date(ctx.now) } });
}

/** An earlier attempt left within SETTLE_MS and its result is not visible yet: wait rather than risk a second one. */
function settleOrThrow(ctx: RunCtx, name: string): void {
  const sent = ctx.row.sentAt?.getTime();
  if (sent && ctx.now - sent < SETTLE_MS) throw new ConnectorError('transient', `${name} is still settling the last try. Try again in a minute.`);
}

export async function runJira(ctx: RunCtx): Promise<Outcome> {
  const conn = await connected(ctx.userId, 'jira');
  const meta = conn.meta ?? {};
  const projectId = (conn.target?.id ?? '').split('/')[1];
  if (!projectId || !meta.siteId || !meta.siteUrl || !meta.issueTypeId) throw pickFirst('jira');
  const item = await itemOf(ctx);
  const ref = await meetingRef(ctx.m, ctx.deps.cfg);
  const label = `cue-${refOf(String(ctx.row._id))}`;
  const { siteId, siteUrl, issueTypeId } = meta;
  const issue = await withToken(conn, ctx.deps.http, async (t) => {
    if (ctx.row.sentAt) {
      const found = await findByLabel(ctx.deps.http, t, siteId, siteUrl, label);
      if (found) return found;
      settleOrThrow(ctx, 'Jira');
    }
    await markSent(ctx);
    return createJiraIssue(ctx.deps.http, t, { siteId, siteUrl, projectId, issueTypeId, title: ctx.row.title, description: jiraDescription(item, ref), labels: ['cue', label], dueDate: item.due });
  }, ctx.deps.cfg);
  return { url: issue.url, label: issue.key, externalId: issue.key };
}

export async function runAsana(ctx: RunCtx): Promise<Outcome> {
  const conn = await connected(ctx.userId, 'asana');
  const target = conn.target?.id ?? '';
  const workspaceId = conn.meta?.workspaceId;
  if (!workspaceId || !/^(ws|proj):/.test(target)) throw pickFirst('asana');
  const item = await itemOf(ctx);
  const ref = await meetingRef(ctx.m, ctx.deps.cfg);
  const externalId = `cue-${refOf(String(ctx.row._id))}`;
  const task = await withToken(conn, ctx.deps.http, async (t) => {
    if (ctx.row.sentAt) {
      const found = await findExternal(ctx.deps.http, t, externalId);
      if (found) return found;
    }
    await markSent(ctx);
    return createAsanaTask(ctx.deps.http, t, { target, workspaceId, title: ctx.row.title, notes: plainDescription(item, ref), dueOn: item.due, externalId });
  }, ctx.deps.cfg);
  return { url: task.url, label: 'Asana task', externalId: task.gid };
}

export async function runNotion(ctx: RunCtx): Promise<Outcome> {
  const conn = await connected(ctx.userId, 'notion');
  const [kind, id] = (conn.target?.id ?? '').split(':');
  if (!id || (kind !== 'page' && kind !== 'database')) throw pickFirst('notion');
  const ref = await meetingRef(ctx.m, ctx.deps.cfg);
  const marker = `#cue-${refOf(String(ctx.row._id))}`;
  const blocks = notionBlocks(notesIn(ctx.m, String(ctx.m.userId), true), ref, marker);
  const title = notionTitle(ref);
  const label = `Added to ${conn.target?.name ?? 'Notion'}`;
  return withToken(conn, ctx.deps.http, async (t) => {
    const http = ctx.deps.http;
    if (ctx.row.sentAt) {
      if (kind === 'page') {
        const seen = await findOnPage(http, t, id, marker);
        if (seen.found) return { url: `https://www.notion.so/${id.replace(/-/g, '')}`, label };
        if (!seen.complete) throw new ConnectorError('fatal', 'Cue could not check the whole page. Look in Notion before trying again.');
      } else {
        const row = await findInDatabase(http, t, id, title, new Date(ctx.row.sentAt.getTime() - 5 * 60_000), conn.meta?.botId ?? '');
        if (row) return { url: row.url, label };
      }
      settleOrThrow(ctx, 'Notion');
    }
    await markSent(ctx);
    const made = kind === 'page' ? await appendToPage(http, t, id, blocks) : await createRow(http, t, id, title, blocks);
    return { url: made.url, label };
  }, ctx.deps.cfg);
}

export async function runCalendar(ctx: RunCtx): Promise<Outcome> {
  const conn = await connected(ctx.userId, 'google-calendar');
  const [next, input, ref] = await Promise.all([nextEventOf(ctx.m, ctx.now), draftInputOf(ctx.m), meetingRef(ctx.m, ctx.deps.cfg)]);
  const agenda = agendaDraft(input);
  const description = `${agenda.body}\n\nDrafted by Cue from the meeting: ${ref.link}`;
  const id = ctx.row.externalId ?? eventIdFor(String(ctx.row._id));
  await markSent(ctx);
  const ev = await withToken(conn, ctx.deps.http, (t) => insertEvent(ctx.deps.http, t, {
    id, title: ctx.row.title, description, start: next.start, minutes: next.minutes, timeZone: next.zone, attendees: next.emails,
  }), ctx.deps.cfg);
  return { url: ev.url, label: 'Tentative event on your calendar', externalId: ev.id };
}
