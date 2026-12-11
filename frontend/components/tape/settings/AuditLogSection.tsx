'use client';

import { useCallback, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { asLoadError } from '@/lib/net/loadError';
import { AUDIT_TYPES, downloadAuditCsv, loadWorkspaceAudit, type ActivityFilter, type ActivityPage } from '@/lib/activity/api';
import { loadWorkspaces, type WorkspaceSummary } from '@/lib/workspaces/api';
import { ActivityList, useActivityPages } from '../activity/ActivityList';
import { LoadFailed } from '../states/LoadFailed';
import { Filters } from './ActivitySection';
import { BTN_SECONDARY } from '../ui';

/**
 * Settings > Audit log (adv-audit-logs), owners and admins. GitHub's
 * organization audit log and Slack's and Notion's: the same who-did-what
 * list as Activity, plus sign-ins, two-step, single sign-on and billing, and
 * where each came from (country and device). Filters in one row, Export CSV
 * at the top right of the list, and one quiet line saying how far back this
 * plan sees (Notion and Slack tie history to the plan). Read-only: no line can
 * be changed or removed, here or on the server.
 */

const WHO_MAY = 'Only the workspace owner and admins can see the audit log.';

function Export({ workspaceId, f }: { workspaceId: string; f: ActivityFilter }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const go = async () => {
    setState('busy');
    try { await downloadAuditCsv(workspaceId, f); setState('idle'); } catch { setState('failed'); }
  };
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" onClick={() => void go()} disabled={state === 'busy'} className={BTN_SECONDARY} data-testid="audit-export">
        {state === 'busy' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Download size={14} aria-hidden />} Export CSV
      </button>
      {state === 'failed' && <p role="status" className="text-[13px] text-black">The file did not download. Try again.</p>}
    </div>
  );
}

function AuditLog({ ws }: { ws: WorkspaceSummary }) {
  const [f, setF] = useState<ActivityFilter>({});
  const [people, setPeople] = useState<Array<{ id: string; name: string }>>([]);
  const [days, setDays] = useState<number | null>(null);
  const key = `audit:${ws.id}:${f.actor ?? ''}:${f.type ?? ''}:${f.from ?? ''}:${f.to ?? ''}`;
  const load = useCallback(async (before: string | null): Promise<ActivityPage> => {
    const page = await loadWorkspaceAudit(ws.id, f, before);
    if (page.people) setPeople((cur) => (cur.length >= page.people!.length ? cur : page.people!));
    if (typeof page.days === 'number') setDays(page.days);
    return page;
  }, [ws.id, f]);
  const pages = useActivityPages(key, load);
  if (pages.first.error && asLoadError(pages.first.error).kind === 'denied') return <p className="rounded-[20px] bg-[#F6F7F8] px-5 py-4 text-[15px] text-[#4A4E55]">{WHO_MAY}</p>;
  const filtered = Boolean(f.actor || f.type || f.from || f.to);
  return (
    <div className="space-y-6" data-testid="audit-log">
      <Filters f={f} people={people} onChange={setF} types={AUDIT_TYPES} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-[460px] text-[14px] text-[#4A4E55]">
          Everything people did in {ws.name}, with where they were. Lines cannot be changed or deleted.
          {days !== null && <> Your plan shows the last {days === 365 ? 'year' : `${days} days`}.</>}
        </p>
        <Export workspaceId={ws.id} f={f} />
      </div>
      <ActivityList pages={pages} what="the audit log" empty={filtered ? 'Nothing matches these filters.' : 'Nothing has been recorded yet.'} />
    </div>
  );
}

export function AuditLogSection() {
  const list = useApiData('workspaces', loadWorkspaces);
  if (list.error && !list.data) return <LoadFailed error={list.error} what="your workspace" onRetry={list.retry} />;
  if (!list.data) return null;
  const ws = list.data.workspaces.find((w) => w.id === list.data!.current);
  if (!ws) return null;
  if (ws.role !== 'owner' && ws.role !== 'admin') return <p className="rounded-[20px] bg-[#F6F7F8] px-5 py-4 text-[15px] text-[#4A4E55]">{WHO_MAY}</p>;
  return <AuditLog key={ws.id} ws={ws} />;
}
