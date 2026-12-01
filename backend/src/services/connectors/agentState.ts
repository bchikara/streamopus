import mongoose from 'mongoose';
import type { IMeeting } from '../../models/Meeting';
import { AgentAction } from '../../models/AgentAction';
import { Connection } from '../../models/Connection';
import { notesOf } from '../meetingNotesStore';
import { dayLabelIn, draftInputOf, meetingZone, recipientsOf } from '../meetingFollowUp';
import { templateDraft, type FollowUpBody } from '../../utils/meetingDrafts';
import { CONNECTOR_TOOLS, type ConnectorTool } from './catalogue';
import { connectorConfig, toolState, type ConnectorConfig, type ToolState } from './config';
import { buildProposals, type ConnIn, type Need, type NotesIn, type Proposal, type RecordIn } from './proposals';
import type { MeetingRef } from './messages';
import { policyFor, toolAllowed } from '../meetingPolicy';
import type { MeetingPolicy } from '../../utils/meetingPolicy';

/**
 * Loads what proposals.ts needs for one meeting and one person: their
 * connections, their stored action rows, the notes, and (host) the follow-up
 * email that would go. Shared by the meeting page, approve and autopilot.
 */

export type AgentMeeting = Pick<IMeeting, '_id' | 'userId' | 'sessionId' | 'workspaceId' | 'name' | 'startedAt' | 'people' | 'optedOut' | 'lines' | 'notes' | 'followUp'>;

const oid = (v: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(v);

/** Each tool's state on this server, and 'blocked' where the meeting's workspace policy does not allow it. */
export function toolStates(cfg: ConnectorConfig, policy?: MeetingPolicy): Record<ConnectorTool, ToolState> {
  return Object.fromEntries(CONNECTOR_TOOLS.map((t) => {
    const st = toolState(cfg, t);
    return [t, policy && st !== 'not-built' && !toolAllowed(policy, t) ? 'blocked' : st];
  })) as Record<ConnectorTool, ToolState>;
}

export function notesIn(m: AgentMeeting): NotesIn {
  const n = notesOf(m).notes;
  return { summary: n.summary, decisions: n.decisions.map((d) => ({ text: d.text })), actions: n.actions.map((a) => ({ id: a.id, text: a.text, owner: a.owner, ownerUserId: a.ownerUserId, due: a.due, dueText: a.dueText, done: a.done })) };
}

/** The follow-up email that "Send the follow-up email" sends: the saved draft, or the one written from the notes. */
export async function followUpToSend(m: AgentMeeting): Promise<FollowUpBody> {
  const recipients = await recipientsOf(m);
  const canEmail = new Set(recipients.filter((r) => r.canEmail).map((r) => r.userId));
  if (m.followUp?.subject && m.followUp.body) return { subject: m.followUp.subject, body: m.followUp.body, to: m.followUp.to.filter((id) => canEmail.has(id)) };
  const d = templateDraft('followup', await draftInputOf(m));
  return { subject: d.subject, body: d.body, to: [...canEmail] };
}

export async function meetingRef(m: AgentMeeting, cfg: ConnectorConfig = connectorConfig()): Promise<MeetingRef> {
  const zone = await meetingZone(m.sessionId);
  return { name: m.name, day: dayLabelIn(new Date(m.startedAt), zone), link: `${cfg.frontendUrl}/dashboard/library/meeting/${String(m._id)}` };
}

export async function recordsOf(meetingId: unknown, userId: string): Promise<RecordIn[]> {
  return AgentAction.find({ meetingId, userId: oid(userId) }).sort({ createdAt: 1 }).lean<RecordIn[]>();
}

export async function connsOf(userId: string): Promise<ConnIn[]> {
  return Connection.find({ userId: oid(userId) }).select('tool status target').lean<ConnIn[]>();
}

export interface AgentView { proposals: Proposal[]; needs: Need[] }

export async function agentView(m: AgentMeeting, userId: string, host: boolean, cfg: ConnectorConfig = connectorConfig()): Promise<AgentView> {
  const [conns, records, fu, ctx] = await Promise.all([
    connsOf(userId), recordsOf(m._id, userId), host ? followUpToSend(m) : Promise.resolve(null), policyFor(m),
  ]);
  return buildProposals({
    notes: notesIn(m), host, conns, records, toolStates: toolStates(cfg, ctx.policy),
    followUp: { sentAt: m.followUp?.sentAt, recipients: fu?.to.length ?? 0 },
  });
}
