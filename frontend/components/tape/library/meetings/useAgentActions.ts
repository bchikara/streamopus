'use client';

import { useCallback, useState } from 'react';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { pickAgent, runProposal, skipProposal, type AgentReply } from '@/lib/connectors/api';
import type { Proposal } from '@/lib/connectors/tools';

/**
 * A meeting's agent proposals (backend controllers/meetingAgentController.ts).
 * Approve runs one and puts its outcome in place of the row; a row shows
 * "Working…" while its own call is out (nothing else on the page waits).
 * Skip and Bring back reload the list from the server's answer.
 */

export function useAgentActions(meetingId: string) {
  const q = useApiData<AgentReply>(`meeting-agent:${meetingId}`, () => getData(`/api/meetings/${meetingId}/agent`, pickAgent), { refreshOnReconnect: false });
  const [running, setRunning] = useState<Record<string, boolean>>({});
  const [lines, setLines] = useState<Record<string, string>>({});
  const { setData } = q;

  const put = useCallback((p: Proposal) => {
    setData((prev) => (prev ? { ...prev, proposals: prev.proposals.map((x) => (x.key === p.key ? p : x)) } : (prev as unknown as AgentReply)));
  }, [setData]);

  const run = useCallback(async (key: string, title?: string) => {
    setRunning((r) => ({ ...r, [key]: true }));
    setLines((l) => ({ ...l, [key]: '' }));
    const r = await runProposal(meetingId, key, title);
    setRunning((s) => ({ ...s, [key]: false }));
    if (r.ok) put(r.value); else setLines((l) => ({ ...l, [key]: r.message }));
  }, [meetingId, put]);

  const skip = useCallback(async (key: string, on: boolean) => {
    const r = await skipProposal(meetingId, key, on);
    if (r.ok) setData(r.value); else setLines((l) => ({ ...l, [key]: r.message }));
  }, [meetingId, setData]);

  return { ...q, running, lines, run, skip };
}
