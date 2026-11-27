'use client';

import { useState } from 'react';
import { logger } from '@/lib/logger';
import { useApiData } from '@/lib/net/useApiData';
import { KIND_LABELS, loadNotificationSettings, saveEmailKinds, type NotificationKind, type NotificationSettings } from '@/lib/notifications/api';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { Group, Toggle } from './parts';
import { NotSetUp } from '../states/NotSetUp';

/**
 * Which notifications also come by email. Riverside and Descript: every event
 * shows in the app; email is a per-kind choice, off until you turn it on. A
 * change saves at once (no Save button, like the rest of Settings); a failed
 * save puts the switch back and says so in one calm line.
 */
export function NotificationSection() {
  const q = useApiData<NotificationSettings>('notification-settings', loadNotificationSettings);
  const [problem, setProblem] = useState<string | null>(null);
  const data = q.data;
  if (!data && q.error) return <LoadFailed error={q.error} what="your notification settings" onRetry={q.retry} />;
  if (!data) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading your notification settings" lines={5} /></div>;

  const set = (kind: NotificationKind, on: boolean) => {
    const before = data;
    const email = on ? [...new Set([...data.email, kind])] : data.email.filter((k) => k !== kind);
    q.setData({ ...data, email });
    setProblem(null);
    saveEmailKinds(email).then((saved) => q.setData(saved)).catch((e: unknown) => {
      logger.warn('Notification settings not saved', e);
      q.setData(before);
      setProblem('That change was not saved. Try again.');
    });
  };

  return (
    <div className="space-y-4">
      <p className="text-[15px] text-[#4A4E55]">Everything shows under the bell at the top. Choose what also arrives by email.</p>
      {!data.emailAvailable && (
        <NotSetUp testId="notifications-email-off" className="text-[14px] text-[#4A4E55]" what="Email" fallback="Your choices are saved and start working once it is." />
      )}
      <Group title="Also email me when">
        {KIND_LABELS.map((k) => (
          <Toggle key={k.kind} label={k.label} hint={k.hint} on={data.email.includes(k.kind)} onChange={(on) => set(k.kind, on)} />
        ))}
      </Group>
      {problem && <p role="status" className="text-[14px] text-black">{problem}</p>}
    </div>
  );
}
