'use client';

import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { BTN_SECONDARY } from '../ui';
import { PaymentCell, RefundAll } from './PaymentCell';
import { downloadCsv, loadRegistrants, type RegistrantRow, type WebinarField } from './api';

/**
 * Who registered (Zoom Webinar's registrant report, Luma's guest list): one
 * row per person with their answers, newest first, and Export CSV. Exporting
 * keeps the list past the automatic deletion (the page says so).
 */

export function RegistrantsTable({ sessionId, title, retentionDays, exported, onExported }: { sessionId: string; title: string; retentionDays: number; exported: boolean; onExported: () => void }) {
  const { data, error, loading, retry } = useApiData<{ fields: WebinarField[]; registrants: RegistrantRow[] }>(`registrants:${sessionId}`, () => loadRegistrants(sessionId), { pollMs: 60_000 });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const exportCsv = async () => {
    setBusy(true); setFailed(false);
    const ok = await downloadCsv(sessionId, title).catch(() => false);
    if (ok) onExported(); else setFailed(true);
    setBusy(false);
  };
  if (loading) return <RowsSkeleton label="Loading registrants" rows={3} frame={false} />;
  if (!data) return error ? <LoadFailed error={error} what="registrants" onRetry={retry} compact /> : null;
  const { fields, registrants } = data;
  const paidPage = registrants.some((r) => r.payment);
  const paidCount = registrants.filter((r) => r.payment?.status === 'paid').length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[15px] text-[#4A4E55]">{registrants.length === 1 ? '1 person registered' : `${registrants.length} people registered`}</p>
        <span className="flex flex-wrap items-center gap-2">
          <RefundAll sessionId={sessionId} paid={paidCount} onChanged={retry} />
          <button type="button" disabled={busy || registrants.length === 0} onClick={() => void exportCsv()} className={BTN_SECONDARY}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Export CSV
          </button>
        </span>
      </div>
      {failed && <p role="status" className="text-[14px] text-[#4A4E55]">The export did not download. Try again.</p>}
      <p className="text-[13px] text-[#6B6F76]">
        {exported ? 'You exported this list, so it is kept until you delete the booking.' : `Registrants are deleted ${retentionDays} days after the show unless you export them.`}
      </p>
      {registrants.length === 0
        ? <p className="rounded-[16px] border-2 border-dashed border-[#C9CDD2] p-6 text-center text-[15px] text-[#4A4E55]">No one has registered yet. Share the page link to get sign-ups.</p>
        : (
          <div className="overflow-x-auto rounded-[20px] border-[1.5px] border-black bg-white">
            <table className="w-full min-w-[560px] text-left text-[14px]">
              <thead className="border-b border-[#E3E5E8] text-[13px] text-[#4A4E55]">
                <tr><th className="px-4 py-3 font-medium">Name</th><th className="px-4 py-3 font-medium">Email</th><th className="px-4 py-3 font-medium">Registered</th>
                  {fields.map((f) => <th key={f.id} className="px-4 py-3 font-medium">{f.label}</th>)}
                  <th className="px-4 py-3 font-medium">Emails</th>
                  {paidPage && <th className="px-4 py-3 font-medium">Payment</th>}</tr>
              </thead>
              <tbody className="divide-y divide-[#E3E5E8]">
                {registrants.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-medium">{r.name}</td>
                    <td className="px-4 py-3">{r.email}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#4A4E55]">{new Date(r.registeredAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                    {fields.map((f) => <td key={f.id} className="px-4 py-3">{r.answers.find((a) => a.fieldId === f.id)?.value ?? ''}</td>)}
                    <td className="px-4 py-3 text-[#4A4E55]">{r.unsubscribed ? 'Stopped' : 'On'}</td>
                    {paidPage && <td className="px-4 py-3"><PaymentCell sessionId={sessionId} r={r} onChanged={retry} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}
