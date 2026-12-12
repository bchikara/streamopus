'use client';

import { useCallback, useState } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { loadWorkspaceActivity, MEMBER_TYPES, TYPE_LABEL, type ActivityFilter, type ActivityPage, type ActivityType } from '@/lib/activity/api';
import { loadWorkspaces } from '@/lib/workspaces/api';
import { ActivityList, useActivityPages } from '../activity/ActivityList';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_SECONDARY, INPUT } from '../ui';

/**
 * Settings > Activity: who did what in this workspace, and when. Filters by
 * person, kind of work and dates, as Figma's and Linear's admin activity
 * logs do; the filters sit in one row above the list and apply at once.
 * Entries are kept for a year.
 */

const SELECT = `${INPUT} !rounded-full !py-2 !text-[14px]`;

/** Person, kind and dates in one row (shared with Settings > Audit log, which offers every kind). */
export function Filters({ f, people, onChange, types = MEMBER_TYPES }: { f: ActivityFilter; people: Array<{ id: string; name: string }>; onChange: (f: ActivityFilter) => void; types?: readonly ActivityType[] }) {
  const set = (patch: Partial<ActivityFilter>) => onChange({ ...f, ...patch });
  const any = Boolean(f.actor || f.type || f.from || f.to);
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_auto] lg:items-end" role="group" aria-label="Filter the activity">
      <label className="block space-y-1.5">
        <span className="text-[13px] font-medium">Person</span>
        <select value={f.actor ?? ''} onChange={(e) => set({ actor: e.target.value })} className={SELECT} data-testid="activity-person">
          <option value="">Everyone</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="block space-y-1.5">
        <span className="text-[13px] font-medium">Kind</span>
        <select value={f.type ?? ''} onChange={(e) => set({ type: e.target.value as ActivityType | '' })} className={SELECT} data-testid="activity-type">
          <option value="">Everything</option>
          {types.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
        </select>
      </label>
      <label className="block space-y-1.5">
        <span className="text-[13px] font-medium">From</span>
        <input type="date" value={f.from ?? ''} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} className={`${INPUT} !py-2 !text-[14px]`} data-testid="activity-from" />
      </label>
      <label className="block space-y-1.5">
        <span className="text-[13px] font-medium">To</span>
        <input type="date" value={f.to ?? ''} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} className={`${INPUT} !py-2 !text-[14px]`} data-testid="activity-to" />
      </label>
      <button type="button" disabled={!any} onClick={() => onChange({})} className={BTN_SECONDARY}>Clear</button>
    </div>
  );
}

function WorkspaceLog({ workspaceId }: { workspaceId: string }) {
  const [f, setF] = useState<ActivityFilter>({});
  const [people, setPeople] = useState<Array<{ id: string; name: string }>>([]);
  const key = `activity:${workspaceId}:${f.actor ?? ''}:${f.type ?? ''}:${f.from ?? ''}:${f.to ?? ''}`;
  const load = useCallback(async (before: string | null): Promise<ActivityPage> => {
    const page = await loadWorkspaceActivity(workspaceId, f, before);
    if (page.people) setPeople((cur) => (cur.length >= page.people!.length ? cur : page.people!));
    return page;
  }, [workspaceId, f]);
  const pages = useActivityPages(key, load);
  const filtered = Boolean(f.actor || f.type || f.from || f.to);
  return (
    <div className="space-y-6">
      <Filters f={f} people={people} onChange={setF} />
      <ActivityList pages={pages} what="the activity" empty={filtered ? 'Nothing matches these filters.' : 'Nothing has happened in this workspace yet. Shows, edits, exports, people and approvals will show here.'} />
      <p className="text-[13px] text-[#6B6F76]">Activity is kept for one year.</p>
    </div>
  );
}

export function ActivitySection() {
  const list = useApiData('workspaces', loadWorkspaces);
  if (list.error && !list.data) return <LoadFailed error={list.error} what="your workspace" onRetry={list.retry} />;
  if (!list.data) return null;
  return <WorkspaceLog key={list.data.current} workspaceId={list.data.current} />;
}
