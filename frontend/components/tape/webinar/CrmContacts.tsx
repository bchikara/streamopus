'use client';

import { RefreshCw } from 'lucide-react';
import { BTN_SECONDARY } from '../ui';
import { STATE_LABEL, STATUS_LABEL, type CrmView, type SyncState } from './crmApi';

/**
 * Where each registrant stands in the CRM (Livestorm's integration log, one
 * row per contact): what was sent last, and whether it went. A failed row
 * carries the CRM's own reason in plain words; red only for a real failure.
 */

const STATE_TONE: Record<SyncState, string> = {
  synced: 'bg-[#C7F000] text-black ring-1 ring-black',
  pending: 'bg-[#F6F7F8] text-[#4A4E55] ring-1 ring-[#E3E5E8]',
  retrying: 'bg-[#F6F7F8] text-[#4A4E55] ring-1 ring-[#E3E5E8]',
  failed: 'bg-white text-[#C42A14] ring-[1.5px] ring-[#FF3B1F]',
  reconnect: 'bg-white text-black ring-[1.5px] ring-black',
};

export function CrmContacts({ view, onRefresh }: { view: CrmView; onRefresh: () => void }) {
  const { rows, counts } = view.contacts;
  return (
    <section aria-label="Contacts" className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[15px] font-semibold">Contacts</p>
        <p className="text-[14px] text-[#4A4E55]">{counts.synced} sent{counts.pending + counts.retrying ? `, ${counts.pending + counts.retrying} on the way` : ''}</p>
        <button type="button" onClick={onRefresh} className={`${BTN_SECONDARY} ml-auto`}><RefreshCw size={14} /> Refresh</button>
      </div>
      {rows.length === 0
        ? <p className="rounded-[16px] bg-[#F6F7F8] p-4 text-[14px] text-[#4A4E55]">Nobody sent yet. New registrants go as they sign up; attendance goes after the show.</p>
        : (
          <div className="overflow-x-auto rounded-[16px] border-[1.5px] border-black">
            <table className="w-full min-w-[560px] text-left text-[14px]">
              <thead className="bg-[#F6F7F8] text-[13px] text-[#4A4E55]">
                <tr><th className="px-3 py-2 font-medium">Person</th><th className="px-3 py-2 font-medium">Status sent</th><th className="px-3 py-2 font-medium">Sync</th></tr>
              </thead>
              <tbody className="divide-y divide-[#E3E5E8]">
                {rows.map((r) => (
                  <tr key={r.registrantId} data-testid="crm-contact" data-state={r.state}>
                    <td className="px-3 py-2"><span className="block font-medium">{r.name}</span><span className="text-[13px] text-[#4A4E55]">{r.email}</span></td>
                    <td className="px-3 py-2">{r.status ? STATUS_LABEL[r.status] : '-'}</td>
                    <td className="px-3 py-2">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-medium ${STATE_TONE[r.state]}`}>{STATE_LABEL[r.state]}</span>
                      {r.error && r.state !== 'synced' && <span className="mt-1 block max-w-[320px] text-[13px] text-[#4A4E55]">{r.error}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </section>
  );
}
