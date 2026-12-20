'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHECKBOX, INPUT } from '../ui';
import { Group, Row } from './parts';

/**
 * Workspace Slack alerts (Linear's Slack integration: one row, which channel,
 * what posts, a Send test; Filestage's review alerts). Owners and admins pick
 * their own Slack connection from Meeting tools, or paste an incoming-webhook
 * address. The channel sees who did what and a link, never comment text.
 * Saves in place; a channel Slack stopped taking shows its reason here.
 */

type SlackEvent = 'comment' | 'mention' | 'approval_request' | 'approval_decision';
interface Alerts { on: boolean; channel: string; source: 'connection' | 'webhook'; events: SlackEvent[]; lastError?: string; off?: boolean }
interface Page { alerts: Alerts | null; myConnection: string | null }

const EVENTS: Array<{ id: SlackEvent; label: string }> = [
  { id: 'comment', label: 'Comments and replies' }, { id: 'mention', label: 'Mentions' },
  { id: 'approval_request', label: 'Approval requests' }, { id: 'approval_decision', label: 'Approval decisions' },
];
const SMALL = `${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`;

const load = (ws: string) => getData(`/api/access/slack/${encodeURIComponent(ws)}`, (b) => ('alerts' in b ? { alerts: (b.alerts as Alerts | null) ?? null, myConnection: (b.myConnection as string | null) ?? null } : undefined));

export function SlackAlerts({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  const q = useApiData<Page>(canManage ? `slack-alerts:${workspaceId}` : null, () => load(workspaceId));
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  if (!canManage || !q.data) return null;
  const { alerts, myConnection } = q.data;
  const run = async (fn: () => Promise<{ success?: boolean; message?: string } & Record<string, unknown>>, done: string) => {
    setBusy(true); setNote('');
    const r = await fn();
    setBusy(false);
    setNote(r.success === false ? r.message ?? 'That did not work. Try again.' : done);
    q.retry();
  };
  const path = `/api/access/slack/${encodeURIComponent(workspaceId)}`;
  const put = (body: unknown) => run(async () => (await api.put<unknown>(path, body)) as unknown as { success?: boolean; message?: string }, 'Saved.');
  const toggle = (id: SlackEvent, on: boolean) => alerts && put({ events: on ? [...new Set([...alerts.events, id])] : alerts.events.filter((e) => e !== id) });
  return (
    <Group title="Slack alerts">
      <Row title={alerts ? (alerts.off ? 'Slack alerts are paused' : `Posting to ${alerts.channel}`) : 'Post comments and approvals to Slack'} hint={alerts?.lastError ?? 'The channel sees who did what on which work, with a link. Never the words of a comment or a transcript.'} stack>
        <div className="space-y-3" data-testid="slack-alerts">
          {alerts && (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {EVENTS.map((e) => (
                <label key={e.id} className="flex items-center gap-2 text-[14px]"><input type="checkbox" className={CHECKBOX} checked={alerts.events.includes(e.id)} disabled={busy} onChange={(ev) => void toggle(e.id, ev.target.checked)} /> {e.label}</label>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {myConnection && <button type="button" disabled={busy} className={BTN_PRIMARY_SM} onClick={() => void put({ useMyConnection: true })} data-testid="slack-use-mine">Use my Slack: {myConnection}</button>}
            {alerts && <button type="button" disabled={busy} className={SMALL} onClick={() => void run(async () => (await api.post<unknown>(`${path}/test`, {})) as unknown as { success?: boolean }, 'Test sent. Look in the channel.')}>Send a test</button>}
            {alerts && <button type="button" disabled={busy} className={SMALL} onClick={() => void run(async () => (await api.delete<unknown>(path)) as unknown as { success?: boolean }, 'Slack alerts are off.')}>Turn off</button>}
          </div>
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void put({ webhookUrl: url.trim() }).then(() => setUrl('')); }}>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.slack.com/services/..." aria-label="Slack incoming webhook address" className={`${INPUT} min-w-0 flex-1 !py-1.5 !text-[14px]`} />
            <button type="submit" disabled={busy || !url.trim()} className={SMALL}>Use this address</button>
          </form>
          {note && <p role="status" className="text-[13px] text-[#4A4E55]">{note}</p>}
        </div>
      </Row>
    </Group>
  );
}
