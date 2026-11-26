import { failureOfResponse } from '@/lib/net/loadError';
import { apiUrl, hostFetch, type PageBrand } from './api';

/**
 * Attendance certificates over REST (backend controllers/certificate*.ts):
 * the host's design, attendance list and actions, the watch page's heartbeat
 * and the public verification lookup.
 */

export type CertLayout = 'classic' | 'modern';
export type CertPaper = 'a4' | 'letter';

export interface CertificateDesign {
  enabled: boolean; minMinutes: number | null; replayCounts: boolean; title: string; body: string;
  signName: string; signTitle: string; signImage: string; layout: CertLayout; paper: CertPaper; autoSend: boolean;
}

export interface CertRule { minMinutes: number; defaultMinutes: number; bookedMinutes: number }

export interface AttendanceRow {
  registrantId: string; name: string; email: string; liveMinutes: number; replayMinutes: number; attended: boolean; unsubscribed: boolean;
  certificate: { id: string; code: string; url: string; issuedAt: string; emailedAt: string | null; revokedAt: string | null } | null;
}

export interface CertificatesData { design: CertificateDesign; rule: CertRule; brand: PageBrand; host: string; rows: AttendanceRow[] }

export interface VerifiedCertificate { code: string; name: string; event: string; issuer: string; date: string; minutes: number; issuedAt: string; revoked: boolean }

const base = (sessionId: string) => `/api/webinars/session/${encodeURIComponent(sessionId)}`;

async function body(r: Response): Promise<Record<string, unknown>> {
  return (await r.json().catch(() => ({}))) as Record<string, unknown>;
}

export async function loadCertificates(sessionId: string): Promise<CertificatesData> {
  const r = await hostFetch(`${base(sessionId)}/certificates`);
  if (!r.ok) throw failureOfResponse(r);
  const b = await body(r);
  return { design: b.design as CertificateDesign, rule: b.rule as CertRule, brand: b.brand as PageBrand, host: String(b.host ?? ''), rows: b.rows as AttendanceRow[] };
}

export async function saveDesign(sessionId: string, design: Partial<CertificateDesign>): Promise<{ design: CertificateDesign; rule: CertRule } | string> {
  const r = await hostFetch(`${base(sessionId)}/certificates/design`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(design) });
  const b = await body(r);
  return r.ok ? { design: b.design as CertificateDesign, rule: b.rule as CertRule } : String(b.message ?? 'Could not save. Try again.');
}

/** Opens the PDF of the unsaved design in a new tab (a blob: the request carries the sign-in). */
export async function openPreview(sessionId: string, design: CertificateDesign): Promise<string | null> {
  const tab = window.open('', '_blank');
  const r = await hostFetch(`${base(sessionId)}/certificates/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(design) });
  if (!r.ok) { tab?.close(); return String((await body(r)).message ?? 'Could not make the preview. Try again.'); }
  const url = URL.createObjectURL(await r.blob());
  if (tab) tab.location.href = url; else window.location.href = url;
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return null;
}

export async function issueNow(sessionId: string): Promise<{ issued: number; rows: AttendanceRow[] } | string> {
  const r = await hostFetch(`${base(sessionId)}/certificates/issue`, { method: 'POST' });
  const b = await body(r);
  return r.ok ? { issued: Number(b.issued ?? 0), rows: b.rows as AttendanceRow[] } : String(b.message ?? 'Could not issue. Try again.');
}

export async function resend(sessionId: string, certId: string): Promise<string | null> {
  const r = await hostFetch(`${base(sessionId)}/certificates/${certId}/resend`, { method: 'POST' });
  return r.ok ? null : String((await body(r)).message ?? 'Could not send. Try again.');
}

export async function setRevoked(sessionId: string, certId: string, revoked: boolean): Promise<boolean> {
  const r = await hostFetch(`${base(sessionId)}/certificates/${certId}/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revoked }) });
  return r.ok;
}

async function download(path: string, name: string): Promise<boolean> {
  const r = await hostFetch(path);
  if (!r.ok) return false;
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export const downloadAttendanceCsv = (sessionId: string, title: string) =>
  download(`${base(sessionId)}/attendance.csv`, `${title.replace(/[^\w -]+/g, '').trim() || 'attendance'} attendance.csv`);

export const downloadHostPdf = (sessionId: string, certId: string, name: string) =>
  download(`${base(sessionId)}/certificates/${certId}/pdf`, `Certificate ${name.replace(/[^\w -]+/g, '').trim() || 'attendee'}.pdf`);

/** Uploads a signature picture (PNG or JPEG) to the host's assets; answers its address or a message. */
export async function uploadSignature(file: File): Promise<{ url: string } | { error: string }> {
  if (!/^image\/(png|jpeg)$/.test(file.type)) return { error: 'Use a PNG or JPEG picture.' };
  const form = new FormData();
  form.append('file', file);
  form.append('want', 'image');
  const r = await hostFetch('/api/setups/assets', { method: 'POST', body: form });
  const b = await body(r);
  const url = typeof b.url === 'string' ? b.url : '';
  if (!r.ok || !/\.(png|jpg)$/.test(url)) return { error: String(b.message ?? 'Could not upload the picture. Try again.') };
  return { url };
}

export const publicPdfUrl = (code: string) => apiUrl(`/api/webinars/certificates/${encodeURIComponent(code)}/pdf`);

export async function verifyCertificate(code: string): Promise<VerifiedCertificate> {
  const r = await fetch(apiUrl(`/api/webinars/certificates/${encodeURIComponent(code)}`), { cache: 'no-store' });
  if (!r.ok) throw failureOfResponse(r);
  return (await body(r)).certificate as VerifiedCertificate;
}

/** One watch heartbeat; never throws (a missed beat only costs 30 s of credit). */
export async function sendBeat(token: string, kind: 'live' | 'replay'): Promise<void> {
  await fetch(apiUrl(`/api/webinars/watch/${encodeURIComponent(token)}/heartbeat`), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind }), keepalive: true,
  }).catch(() => undefined);
}

/** The placeholders, mirrored from backend utils/certificateRules.ts fillPlaceholders. */
export const PLACEHOLDERS = ['name', 'event', 'date', 'duration'] as const;
export type Fill = Record<(typeof PLACEHOLDERS)[number], string>;

export function fillPlaceholders(template: string, values: Fill): string {
  const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  return template.replace(/\{\s*([a-z]+)\s*\}/gi, (whole, key: string) => {
    const k = key.toLowerCase();
    return (PLACEHOLDERS as readonly string[]).includes(k) ? clean(values[k as keyof Fill]) : whole;
  });
}
