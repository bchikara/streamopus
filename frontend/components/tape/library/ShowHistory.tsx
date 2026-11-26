'use client';

import { useCallback } from 'react';
import { loadShowActivity } from '@/lib/activity/api';
import { ActivityList, useActivityPages } from '../activity/ActivityList';

/**
 * The show's History in the Library: everything done to this show, its takes,
 * edits and exports, by whom and when (Google Docs' version history, Frame.io's
 * activity on a project). The whole workspace's log is in Settings > Activity.
 */
export function ShowHistory({ showId, showName }: { showId: string; showName: string }) {
  const load = useCallback((before: string | null) => loadShowActivity(showId, before), [showId]);
  const pages = useActivityPages(`show-activity:${showId}`, load);
  return (
    <div className="max-w-[820px] space-y-3" data-testid="show-history">
      <p className="text-[14px] text-[#4A4E55]">Everything done in {showName}, newest first. Kept for one year.</p>
      <ActivityList pages={pages} what="this show's history" empty="Nothing recorded for this show yet." />
    </div>
  );
}
