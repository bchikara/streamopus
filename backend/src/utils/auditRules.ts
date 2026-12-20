import type { PlanId } from '../config/plans';
import { toCsv, type Cell } from './interactCsv';
import { ACTIVITY_TTL_SECONDS, typeOf, type ActivityAction } from './activityRules';

/**
 * The workspace audit log (adv-audit-logs), the rules only. The audit log is
 * not a second log: it is the activity log (models/Activity.ts) read by an
 * owner or admin, with every type included (sign-ins, two-step, single
 * sign-on and billing are left out of the members' Activity), where each line
 * came from (country and device), the plan's window, and a CSV export.
 *
 * Patterns: GitHub's organization audit log (filter by person, kind and date,
 * export as CSV, country of the request), Slack's and Notion's audit logs
 * (history depends on the plan; owners and admins only) and Linear's
 * Security > Audit log (append-only, nobody edits a line).
 */

/**
 * How far back each plan sees (draft numbers for the owner, 2026-12-11,
 * like the rest of config/plans.ts): Free 7 days, Creator 30, Pro 90,
 * Business a year. Every line is stored a year whatever the plan (the
 * activity log's TTL), so upgrading shows the older lines at once.
 */
export const AUDIT_DAYS: Readonly<Record<PlanId, number>> = { free: 7, trial: 14, creator: 30, pro: 90, business: 365 };

/** The oldest moment a workspace on this plan may read. */
export function auditWindowStart(plan: PlanId, now: Date): Date {
  const days = Math.min(AUDIT_DAYS[plan] ?? AUDIT_DAYS.free, ACTIVITY_TTL_SECONDS / 86_400);
  return new Date(now.getTime() - days * 86_400_000);
}

/** Rows in one CSV download; a wider range is cut and the file says so. */
export const MAX_EXPORT_ROWS = 10_000;

export interface AuditCsvLine {
  at: string;
  actor: string;
  action: ActivityAction;
  targetKind: string;
  targetName: string;
  detail?: string;
  count: number;
  country?: string | null;
  device?: string;
  /** How: person, autopilot, agent (with its run), api_key (agent-actor-audit). */
  via?: string;
  agentRunId?: string;
}

const CSV_HEAD: Cell[] = ['Time (UTC)', 'Person', 'Action', 'Kind', 'On', 'Detail', 'Times', 'Country', 'Device', 'Via', 'Agent run'];

/**
 * The audit log as CSV (RFC 4180, BOM for Excel, formula injection defused
 * by utils/interactCsv.ts csvCell). `truncated` adds a last line saying the
 * file stops at MAX_EXPORT_ROWS, so a cut export is never mistaken for a full one.
 */
export function auditCsv(lines: AuditCsvLine[], truncated: boolean): string {
  const rows: Cell[][] = [CSV_HEAD];
  for (const l of lines) {
    rows.push([l.at, l.actor, l.action, typeOf(l.action), l.targetName || l.targetKind, l.detail ?? '', l.count, l.country ?? '', l.device ?? '', l.via ?? 'person', l.agentRunId ?? '']);
  }
  if (truncated) rows.push([`Stopped at ${MAX_EXPORT_ROWS} rows. Narrow the dates to download the rest.`]);
  return toCsv(rows);
}

/** The file name of a download: the workspace id and the day, nothing personal. */
export const auditFileName = (workspaceId: string, now: Date): string => `cue-audit-${workspaceId}-${now.toISOString().slice(0, 10)}.csv`;
