'use client';

import { useApiData } from '@/lib/net/useApiData';
import { loadAudit, type AuditRow } from '@/lib/admin/adminApi';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';

/** The staff audit log: every lookup and action, newest first (Retool's audit trail, as a plain table). */

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });

export function AuditTable({ rows, people }: { rows: AuditRow[]; people: Record<string, { name: string; email: string }> }) {
  const who = (id: string | null, system?: boolean) => (system ? 'System' : id ? (people[id]?.email ?? id) : '');
  return (
    <div className="overflow-x-auto rounded-[14px] border-[1.5px] border-black bg-white">
      <table className="w-full text-left text-[13px]">
        <thead className="bg-[#F6F7F8] text-[#4A4E55]"><tr><th className="px-3 py-2 font-medium">When</th><th className="px-3 py-2 font-medium">Who</th><th className="px-3 py-2 font-medium">Action</th><th className="px-3 py-2 font-medium">Account</th><th className="px-3 py-2 font-medium">Detail</th></tr></thead>
        <tbody className="divide-y divide-[#E3E5E8]">
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{when(r.at)}</td>
              <td className="px-3 py-1.5">{who(r.actorId, r.actor === 'system')}</td>
              <td className="px-3 py-1.5 font-mono">{r.action}</td>
              <td className="px-3 py-1.5">{who(r.userId)}</td>
              <td className="max-w-[360px] truncate px-3 py-1.5 text-[#4A4E55]" title={r.detail}>{r.ref ? `${r.ref.kind} ${r.ref.id} ` : ''}{r.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AuditPane() {
  const { data, error, retry } = useApiData('admin-audit', () => loadAudit(), { pollMs: 30_000 });
  if (error && !data) return <LoadFailed error={error} what="the audit log" onRetry={retry} />;
  if (!data) return <RowsSkeleton label="Loading the audit log" />;
  return data.rows.length ? <AuditTable rows={data.rows} people={data.people} /> : <p className="text-[14px] text-[#6B6F76]">No staff actions yet.</p>;
}
