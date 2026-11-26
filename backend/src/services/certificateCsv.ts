import { csvCell } from './webinarIcs';

/**
 * The host's attendance list as CSV (minutes watched live and on the replay,
 * attended, certificate code and status). Pure; checked by
 * services/__checks__/certificates.check.ts.
 */

export interface AttendanceRow {
  registrantId: string; name: string; email: string; liveMinutes: number; replayMinutes: number; attended: boolean; unsubscribed: boolean;
  certificate: { id: string; code: string; url: string; issuedAt: Date; emailedAt: Date | null; revokedAt: Date | null } | null;
}

/** CSV: one row per registrant, formula-looking cells defused (webinarIcs csvCell). */
export function attendanceCsv(rows: AttendanceRow[]): string {
  const head = ['Name', 'Email', 'Minutes live', 'Minutes replay', 'Attended', 'Certificate', 'Certificate status', 'Verify link'];
  const status = (r: AttendanceRow) => (!r.certificate ? '' : r.certificate.revokedAt ? 'Revoked' : r.certificate.emailedAt ? 'Emailed' : 'Issued');
  const body = rows.map((r) => [
    r.name, r.email, String(r.liveMinutes), String(r.replayMinutes), r.attended ? 'Yes' : 'No',
    r.certificate?.code ?? '', status(r), r.certificate?.url ?? '',
  ]);
  return [head, ...body].map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
