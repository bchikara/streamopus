import { ISession } from '../models/Session';
import { IWebinar } from '../models/Webinar';
import Registrant from '../models/Registrant';
import Certificate from '../models/Certificate';
import type { AttendanceRow } from './certificateCsv';
import { attendanceFor, minMinutesOf, verifyLinkOf } from './certificateService';
import { slotOf } from './webinarService';
import { defaultMinMinutes } from '../utils/certificateRules';

/**
 * The host's attendance view: every registrant with minutes watched live and
 * on the replay, whether they attended, and their certificate (code, emailed,
 * revoked). The CSV is in certificateCsv.ts. Owner-only callers in
 * controllers/certificateHostController.ts.
 */

interface CertLean { _id: unknown; registrantId?: unknown; code: string; issuedAt: Date; emailedAt?: Date; revokedAt?: Date }

export type { AttendanceRow };

export async function attendanceRows(w: IWebinar, session: ISession): Promise<AttendanceRow[]> {
  const [rows, certs] = await Promise.all([
    Registrant.find({ webinarId: w._id, source: { $exists: false } }).sort({ createdAt: 1 }).limit(5000).select('name email watch unsubscribedAt'),
    Certificate.find({ webinarId: w._id }).lean<CertLean[]>(),
  ]);
  const byReg = new Map(certs.map((c) => [String(c.registrantId), c]));
  return rows.map((r) => {
    const a = attendanceFor(w, session, r);
    const c = byReg.get(String(r._id));
    return {
      registrantId: String(r._id), name: r.name, email: r.email, liveMinutes: a.liveMinutes, replayMinutes: a.replayMinutes,
      attended: a.attended, unsubscribed: Boolean(r.unsubscribedAt),
      certificate: c ? { id: String(c._id), code: c.code, url: verifyLinkOf(c.code), issuedAt: c.issuedAt, emailedAt: c.emailedAt ?? null, revokedAt: c.revokedAt ?? null } : null,
    };
  });
}

/** The rule as the host sees it: their minimum or the default, and what the default would be. */
export function ruleOf(w: IWebinar, session: ISession): { minMinutes: number; defaultMinutes: number; bookedMinutes: number } {
  const slot = slotOf(session);
  const booked = Math.round((slot.end - slot.start) / 60000);
  return { minMinutes: minMinutesOf(w, session), defaultMinutes: defaultMinMinutes(slot.end - slot.start), bookedMinutes: booked };
}
