import { studioStore } from '../studioStore';
import { logger } from '../../utils/logger';
import type { LiveReport } from '../../utils/recapRules';

/**
 * The last upload report each person's browser already sends (socket
 * `upload:status`, relayed to the host and producers), kept a few minutes in
 * the studio store so the host's recap after the show can draw a live bar.
 * Nothing else is kept: phase, percent, seconds left, offline, time.
 */

export const uploadReportKey = (sessionId: string, userId: string): string => `recap:upload:${sessionId}:${userId}`;
export const UPLOAD_REPORT_TTL_S = 600;

export function keepUploadReport(sessionId: string, userId: string, report: Omit<LiveReport, 'at'>, at: number): void {
  void studioStore().set(uploadReportKey(sessionId, userId), JSON.stringify({ ...report, at }), UPLOAD_REPORT_TTL_S).catch(() => undefined);
}

export async function readUploadReport(sessionId: string, userId: string): Promise<LiveReport | null> {
  try {
    const raw = await studioStore().get(uploadReportKey(sessionId, userId));
    return raw ? (JSON.parse(raw) as LiveReport) : null;
  } catch (error) {
    logger.debug('Recap: upload report unreadable', { error: (error as Error).message });
    return null;
  }
}
