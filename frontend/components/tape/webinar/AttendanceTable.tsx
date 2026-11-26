'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Download, Loader2, Send } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP } from '../ui';
import { downloadAttendanceCsv, downloadHostPdf, issueNow, resend, setRevoked, type AttendanceRow } from './certApi';

/**
 * Who attended and their certificates (Zoom's attendee report next to
 * Accredible's credential list): minutes watched live and on the replay, a
 * plain Attended mark, the certificate code linking to its public page, and
 * per-row Download, Resend, Revoke/Restore. Revoke asks once inline (Stripe,
 * GitHub: the button turns into "Confirm revoke"), never a modal. Every
 * certificate link can be copied as one list (no ZIP), and the whole table
 * exported as CSV.
 */

type Act = (row: AttendanceRow) => Promise<void>;

function RowActions({ row, sessionId, onChanged }: { row: AttendanceRow; sessionId: string; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const c = row.certificate;
  if (!c) return null;
  const run = (what: string, act: Act) => async () => {
    setBusy(what); setNote(null);
    await act(row).catch(() => setNote('Could not reach Cue.'));
    setBusy(null);
  };
  const revoke = run('revoke', async () => {
    if (!c.revokedAt && !confirm) { setConfirm(true); window.setTimeout(() => setConfirm(false), 4000); return; }
    setConfirm(false);
    if (await setRevoked(sessionId, c.id, !c.revokedAt)) onChanged(); else setNote('That did not go through.');
  });
  const send = run('send', async () => { const m = await resend(sessionId, c.id); setNote(m ?? 'Sent'); if (!m) onChanged(); });
  const pdf = run('pdf', async () => { if (!(await downloadHostPdf(sessionId, c.id, row.name))) setNote('The PDF did not download.'); });
  const sm = `${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" onClick={() => void pdf()} disabled={busy !== null} className={sm} aria-label={`Download ${row.name}'s certificate`}>{busy === 'pdf' ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} PDF</button>
      {!c.revokedAt && <button type="button" onClick={() => void send()} disabled={busy !== null || row.unsubscribed} title={row.unsubscribed ? 'They turned off emails for this event' : undefined} className={sm}>{busy === 'send' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Resend</button>}
      <button type="button" onClick={() => void revoke()} disabled={busy !== null} className={`${sm} ${confirm ? '!border-[#FF3B1F] !text-[#FF3B1F]' : ''}`}>
        {c.revokedAt ? 'Restore' : confirm ? 'Confirm revoke' : 'Revoke'}
      </button>
      {note && <span role="status" className="text-[13px] text-[#4A4E55]">{note}</span>}
    </div>
  );
}

function CertCell({ row }: { row: AttendanceRow }) {
  const c = row.certificate;
  if (!c) return <span className="text-[#6B6F76]">{row.attended ? 'Not issued yet' : ''}</span>;
  const state = c.revokedAt ? 'Revoked' : c.emailedAt ? 'Emailed' : 'Issued';
  return (
    <div className="space-y-1">
      <Link href={`/certificate/${c.code}`} target="_blank" className="font-mono text-[13px] underline underline-offset-2">{c.code}</Link>
      <span className={`${CHIP} ml-2`}>{state}</span>
    </div>
  );
}

function LinksList({ rows }: { rows: AttendanceRow[] }) {
  const [copied, setCopied] = useState(false);
  const list = rows.filter((r) => r.certificate && !r.certificate.revokedAt).map((r) => `${r.name}: ${r.certificate?.url}`).join('\n');
  const copy = () => void navigator.clipboard.writeText(list).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }).catch(() => undefined);
  if (!list) return <p className="text-[14px] text-[#4A4E55]">No certificates issued yet.</p>;
  return (
    <div className="space-y-2 rounded-[16px] bg-[#F6F7F8] p-4">
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[13px]">{list}</pre>
      <button type="button" onClick={copy} className={BTN_SECONDARY}>{copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy all links'}</button>
    </div>
  );
}

function Toolbar({ sessionId, title, rows, onRows }: { sessionId: string; title: string; rows: AttendanceRow[]; onRows: (rows: AttendanceRow[]) => void }) {
  const [busy, setBusy] = useState<'issue' | 'csv' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [links, setLinks] = useState(false);
  const issue = async () => {
    setBusy('issue'); setNote(null);
    const r = await issueNow(sessionId).catch(() => 'Could not reach Cue. Try again.');
    if (typeof r === 'string') setNote(r); else { onRows(r.rows); setNote(r.issued ? `Issued ${r.issued} certificate${r.issued === 1 ? '' : 's'}` : 'Everyone who attended already has one'); }
    setBusy(null);
  };
  const csv = async () => {
    setBusy('csv'); setNote(null);
    if (!(await downloadAttendanceCsv(sessionId, title).catch(() => false))) setNote('The export did not download. Try again.');
    setBusy(null);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy !== null} onClick={() => void issue()} className={BTN_PRIMARY_SM}>{busy === 'issue' && <Loader2 size={14} className="animate-spin" />} Issue now</button>
        <button type="button" disabled={busy !== null || !rows.length} onClick={() => void csv()} className={BTN_SECONDARY}>{busy === 'csv' ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Attendance CSV</button>
        <button type="button" aria-expanded={links} onClick={() => setLinks((v) => !v)} className={BTN_SECONDARY}>Certificate links</button>
        {note && <p role="status" className="text-[14px] text-[#4A4E55]">{note}</p>}
      </div>
      {links && <LinksList rows={rows} />}
    </div>
  );
}

export function AttendanceTable({ sessionId, title, rows, onRows, onChanged }: { sessionId: string; title: string; rows: AttendanceRow[]; onRows: (rows: AttendanceRow[]) => void; onChanged: () => void }) {
  const attended = rows.filter((r) => r.attended).length;
  return (
    <div className="space-y-3">
      <p className="text-[15px] text-[#4A4E55]">{attended} of {rows.length} registered attended</p>
      <Toolbar sessionId={sessionId} title={title} rows={rows} onRows={onRows} />
      {rows.length === 0
        ? <p className="rounded-[16px] border-2 border-dashed border-[#C9CDD2] p-6 text-center text-[15px] text-[#4A4E55]">Watch time shows here once registrants open their watch page during the show.</p>
        : (
          <div className="overflow-x-auto rounded-[20px] border-[1.5px] border-black bg-white">
            <table className="w-full min-w-[720px] text-left text-[14px]">
              <thead className="border-b border-[#E3E5E8] text-[13px] text-[#4A4E55]">
                <tr><th className="px-4 py-3 font-medium">Name</th><th className="px-4 py-3 font-medium">Live</th><th className="px-4 py-3 font-medium">Replay</th>
                  <th className="px-4 py-3 font-medium">Attended</th><th className="px-4 py-3 font-medium">Certificate</th><th className="px-4 py-3 font-medium"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody className="divide-y divide-[#E3E5E8]">
                {rows.map((r) => (
                  <tr key={r.registrantId}>
                    <td className="px-4 py-3"><p className="font-medium">{r.name}</p><p className="text-[13px] text-[#4A4E55]">{r.email}</p></td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{r.liveMinutes} min</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{r.replayMinutes} min</td>
                    <td className="px-4 py-3">{r.attended ? 'Yes' : <span className="text-[#6B6F76]">No</span>}</td>
                    <td className="px-4 py-3"><CertCell row={r} /></td>
                    <td className="px-4 py-3"><RowActions row={r} sessionId={sessionId} onChanged={onChanged} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}
