import mongoose from 'mongoose';
import { AgentActionLog, type AgentLogEvent } from '../../models/AgentAction';
import { logger } from '../../utils/logger';

/**
 * The agent's audit log (models/AgentAction.ts AgentActionLog): one line per
 * connect, disconnect, run and outcome. Never throws and never holds up the
 * action it records.
 */

export interface LogLine { userId: string | mongoose.Types.ObjectId; tool: string; event: AgentLogEvent; meetingId?: unknown; key?: string; detail?: string }

export async function logAgent(x: LogLine): Promise<void> {
  try {
    const meetingId = x.meetingId && mongoose.Types.ObjectId.isValid(String(x.meetingId)) ? new mongoose.Types.ObjectId(String(x.meetingId)) : undefined;
    await AgentActionLog.create({
      userId: new mongoose.Types.ObjectId(String(x.userId)), tool: x.tool, event: x.event, key: x.key,
      detail: x.detail ? x.detail.slice(0, 400) : undefined, ...(meetingId ? { meetingId } : {}),
    });
  } catch (error) {
    logger.warn('Agent audit line not written', { event: x.event, error: (error as Error).message });
  }
}

export interface LogView { at: string; tool: string; event: AgentLogEvent; detail?: string; meetingId?: string }

/** The person's latest lines, newest first (Settings > Connected tools, "Recent activity"). */
export async function recentLog(userId: string, limit = 30): Promise<LogView[]> {
  const rows = await AgentActionLog.find({ userId: new mongoose.Types.ObjectId(userId) }).sort({ at: -1 }).limit(limit)
    .lean<Array<{ at: Date; tool: string; event: AgentLogEvent; detail?: string; meetingId?: unknown }>>();
  return rows.map((r) => ({ at: r.at.toISOString(), tool: r.tool, event: r.event, detail: r.detail, meetingId: r.meetingId ? String(r.meetingId) : undefined }));
}
