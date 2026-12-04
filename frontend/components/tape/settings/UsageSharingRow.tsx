'use client';

import { useState } from 'react';
import { logger } from '@/lib/logger';
import { useApiData } from '@/lib/net/useApiData';
import { comingSoonLine } from '@/lib/availability';
import { loadUsageSharing, saveUsageSharing, type UsageSharing } from '@/lib/analytics/preference';
import { Row, Switch } from './parts';

/**
 * Settings > Privacy & data: "Share product usage". Discord's "Use data to
 * improve Discord" and Figma's usage-data setting: one switch in the privacy
 * settings with a plain line on what is shared, saved at once, no dialog. A
 * failed save puts the switch back and says so in one calm line
 * (NotificationSection does the same).
 */
const HINT = 'Tells us which steps you reach, like recording, inviting a guest or publishing, so we can see where Cue gets in the way. Only your account id and counts are sent, never your name, email, recordings or words. No cookies.';

export function UsageSharingRow() {
  const q = useApiData<UsageSharing>('usage-sharing', loadUsageSharing);
  const [problem, setProblem] = useState<string | null>(null);
  const data = q.data;
  if (!data) return <Row title="Share product usage" hint={q.error ? 'Could not load this setting.' : HINT}><span className="text-[14px] text-[#4A4E55]">{q.error ? '' : 'Loading'}</span></Row>;

  const set = (share: boolean) => {
    const before = data;
    q.setData({ ...data, share });
    setProblem(null);
    saveUsageSharing(share).then((saved) => q.setData(saved)).catch((e: unknown) => {
      logger.warn('Usage sharing not saved', e);
      q.setData(before);
      setProblem('That change was not saved. Try again.');
    });
  };

  const hint = problem ?? (data.on ? HINT : `${HINT} ${comingSoonLine('Product analytics', 'Nothing is sent today.')}`);
  return <Row title="Share product usage" hint={hint}><Switch label="Share product usage" on={data.share} onChange={set} /><span role="status" className="sr-only">{problem ?? ''}</span></Row>;
}
