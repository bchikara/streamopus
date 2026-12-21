'use client';

import { useState } from 'react';
import { logger } from '@/lib/logger';
import { useApiData } from '@/lib/net/useApiData';
import {
  BATCH_LABELS, KIND_LABELS, LIFECYCLE_LABELS, loadNotificationSettings, saveBatch, saveEmailKinds, saveLifecycleTopics,
  type BatchSetting, type LifecycleTopic, type NotificationKind, type NotificationSettings,
} from '@/lib/notifications/api';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { Group, Row, Toggle } from './parts';
import { SEGMENT, SEGMENTED } from '../ui';
import { NotSetUp } from '../states/NotSetUp';

/**
 * Which notifications also come by email. Riverside and Descript: every event
 * shows in the app; email is a per-kind choice, off until you turn it on. A
 * change saves at once (no Save button, like the rest of Settings); a failed
 * save puts the switch back and says so in one calm line. "Emails from Cue"
 * (tips, weekly digest, usage alerts) are on until turned off here or with
 * the one-click unsubscribe in any of them.
 */
export function NotificationSection() {
  const q = useApiData<NotificationSettings>('notification-settings', loadNotificationSettings);
  const [problem, setProblem] = useState<string | null>(null);
  const data = q.data;
  if (!data && q.error) return <LoadFailed error={q.error} what="your notification settings" onRetry={q.retry} />;
  if (!data) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading your notification settings" lines={5} /></div>;

  const save = (next: NotificationSettings, write: () => Promise<NotificationSettings>) => {
    const before = data;
    q.setData(next);
    setProblem(null);
    write().then((saved) => q.setData(saved)).catch((e: unknown) => {
      logger.warn('Notification settings not saved', e);
      q.setData(before);
      setProblem('That change was not saved. Try again.');
    });
  };
  const set = (kind: NotificationKind, on: boolean) => {
    const email = on ? [...new Set([...data.email, kind])] : data.email.filter((k) => k !== kind);
    save({ ...data, email }, () => saveEmailKinds(email));
  };
  const setTopic = (topic: LifecycleTopic, on: boolean) => {
    const lifecycle = on ? [...new Set([...data.lifecycle, topic])] : data.lifecycle.filter((t) => t !== topic);
    save({ ...data, lifecycle }, () => saveLifecycleTopics(lifecycle));
  };

  const setBatch = (batch: BatchSetting) => save({ ...data, batch }, () => saveBatch(batch));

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
      {/* Figma batches comment email, Linear sends a mention at once and the rest as a digest: one segmented choice, saved at once. */}
      <Group title="Comment and approval emails">
        <Row title="How often" hint="Comments, replies, approvals and access requests you have not read in Cue come together in one email. Mentions always come at once." stack>
          <div role="radiogroup" aria-label="How often comment and approval emails come" className={`max-w-full overflow-x-auto ${SEGMENTED}`} data-testid="notify-batch">
            {BATCH_LABELS.map((b) => (
              <button key={b.value} type="button" role="radio" aria-checked={data.batch === b.value} onClick={() => setBatch(b.value)} className={`shrink-0 ${SEGMENT}`}>{b.label}</button>
            ))}
          </div>
        </Row>
      </Group>
      <Group title="Emails from Cue">
        {LIFECYCLE_LABELS.map((t) => (
          <Toggle key={t.topic} label={t.label} hint={t.hint} on={data.lifecycle.includes(t.topic)} onChange={(on) => setTopic(t.topic, on)} />
        ))}
      </Group>
      {problem && <p role="status" className="text-[14px] text-black">{problem}</p>}
    </div>
  );
}
