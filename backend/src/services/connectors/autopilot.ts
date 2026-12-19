import Meeting from '../../models/Meeting';
import { Connection } from '../../models/Connection';
import { logger } from '../../utils/logger';
import { agentView, notesIn } from './agentState';
import { approve, type RunDeps } from './runAction';
import { connectorConfig } from './config';
import { fetchHttp } from './connections';
import { TOOLS, type ConnectorTool } from './catalogue';
import { policyFor, toolAllowed } from '../meetingPolicy';
import { meetingAutomationOf } from '../billing/meetingSeats';

/**
 * Autopilot (the AI-worker rule: manual by default, autopilot when the person
 * turns it on per tool in Settings > Meeting tools). When a meeting the
 * person hosted ends, the proposals for each tool on autopilot run as if
 * approved, marked "Done by autopilot" on the meeting page and in the log.
 * A task tool on autopilot (Linear, Jira, Asana) makes issues only for the
 * items the host owns (other people's items wait for a click); Slack posts
 * the recap and Notion adds it. The follow-up email and the calendar draft
 * of the next meeting are never done by autopilot: anything that reaches
 * other people's inbox or calendar always waits for the host.
 */

export async function runAutopilot(meetingId: string, deps: RunDeps = { http: fetchHttp, cfg: connectorConfig() }): Promise<number> {
  const m = await Meeting.findById(meetingId);
  if (!m || m.status !== 'ended') return 0;
  // Autopilot is a plan feature (Pro, Business, the trial) of the meeting's payer, asked at the start of the run;
  // without it, or read-only, or no payer, nothing runs and the proposals wait for a click (services/billing/meetingSeats.ts).
  const level = await meetingAutomationOf(m);
  if (level !== 'full') {
    logger.info('Meeting autopilot skipped: the plan does not include it', { meetingId, reason: level === 'none' ? 'read-only-or-no-payer' : 'plan' });
    return 0;
  }
  const host = String(m.userId);
  // The workspace may turn autopilot off for its meetings, or a tool (utils/meetingPolicy.ts).
  const { policy } = await policyFor(m);
  if (!policy.autopilot) return 0;
  const on = await Connection.find({ userId: m.userId, autopilot: true, status: 'connected' }).select('tool').lean<Array<{ tool: ConnectorTool }>>();
  if (!on.length) return 0;
  const tools = new Set(on.map((c) => c.tool).filter((t) => TOOLS[t].autopilot && toolAllowed(policy, t)));
  const mine = new Set(notesIn(m, host, true).actions.filter((a) => a.ownerUserId === host).map((a) => a.id));
  const { proposals } = await agentView(m, host, true, deps.cfg);
  const due = proposals.filter((p) => p.state === 'ready' && p.tool !== 'cue' && tools.has(p.tool) && (p.kind !== 'task' || (p.itemId !== undefined && mine.has(p.itemId))));
  let ran = 0;
  for (const p of due) {
    const out = await approve(m, host, true, p.key, {}, 'autopilot', deps).catch((e: Error) => { logger.warn('Autopilot action not run', { key: p.key, error: e.message }); return null; });
    if (out?.state === 'done') ran++;
  }
  return ran;
}

export function autopilotLater(meetingId: string): void {
  void runAutopilot(meetingId).catch((error: unknown) => logger.warn('Autopilot did not run', { error: (error as Error).message }));
}
