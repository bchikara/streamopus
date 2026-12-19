'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { BTN_SECONDARY } from '../../ui';
import { EmptyState } from '../../states/EmptyState';
import { RowsSkeleton } from '../../states/Skeleton';
import { distributionApi } from '@/lib/podcast/distribution';
import type { Distribution } from '@/lib/podcast/distributionState';
import { FeedChecklist } from './FeedChecklist';
import { DirectoryRows } from './DirectoryRows';
import { FeedEmailCard } from './FeedEmailCard';
import { FeedExtras } from './FeedExtras';

/**
 * The podcast's Distribution tab: is the feed good (checklist), where is the
 * show listed (one row per app), and the two feed settings that matter for
 * getting listed (owner email exposure, verification and support tags).
 * Pattern from Stripe's account setup checklist and Transistor's
 * distribution page: everything on one scrolling page, in the order you act
 * on it, never a wizard; every save answers with the fresh check so the
 * lines move as you fix things. "Check again" re-reads the feed.
 */

export function DistributionTab({ podcastId }: { podcastId: string }) {
  const [data, setData] = useState<Distribution | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    const r = await distributionApi.get(podcastId);
    setBusy(false);
    if (r.ok) { setData(r.body.distribution); setError(''); } else setError(r.message);
  }, [podcastId]);
  useEffect(() => { void load(); }, [load]);

  if (!data) {
    return error
      ? <EmptyState title="The feed could not be checked." body={error} action={<button type="button" onClick={() => void load()} className={BTN_SECONDARY}>Try again</button>} />
      : <RowsSkeleton label="Checking the feed" rows={5} />;
  }
  return (
    <div className="space-y-10" data-testid="podcast-distribution">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[14px] text-[#4A4E55]">Checked {new Date(data.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. The feed link never changes: apps follow it for new episodes.</p>
        <button type="button" disabled={busy} onClick={() => void load()} className={BTN_SECONDARY}><RefreshCw size={14} aria-hidden className={busy ? 'animate-spin motion-reduce:animate-none' : ''} /> {busy ? 'Checking' : 'Check again'}</button>
      </div>
      {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <FeedChecklist checks={data.checks} />
        <DirectoryRows podcastId={podcastId} data={data} onData={setData} />
      </div>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <FeedEmailCard podcastId={podcastId} data={data} onData={setData} />
        <FeedExtras podcastId={podcastId} data={data} onData={setData} />
      </div>
    </div>
  );
}
