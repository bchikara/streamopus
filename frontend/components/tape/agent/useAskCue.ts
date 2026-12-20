'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getAgentRun, getAgentUsage, listAgentRuns, startAgentRun, stopAgentRun, watchAgentRun, type AgentRun, type AgentUsage, type RunSummary } from '@/lib/agent/api';
import { isOver, refusalLine } from '@/lib/agent/view';

/**
 * The Ask Cue panel's data: usage (tasks left, the estimate, whether it is
 * set up), the run on screen, and the history. A running run is followed by
 * its live events and read again every 3 seconds (the events say "something
 * changed"; approval tokens come only from the read).
 */

const POLL_MS = 3000;

export function useAskCue(open: boolean) {
  const [usage, setUsage] = useState<{ usage: AgentUsage; available: boolean } | null>(null);
  const [usageError, setUsageError] = useState('');
  const [run, setRun] = useState<AgentRun | null>(null);
  const [history, setHistory] = useState<RunSummary[] | null>(null);
  const [startError, setStartError] = useState('');
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const runId = run?.id ?? null;
  const running = run ? !isOver(run.status) : false;
  const loaded = useRef(false);

  const loadUsage = useCallback(async () => {
    const r = await getAgentUsage();
    if (r.ok) { setUsage(r.value); setUsageError(''); } else setUsageError(r.status === 0 ? 'Cue could not be reached.' : r.message);
  }, []);
  const loadHistory = useCallback(async () => {
    const r = await listAgentRuns(20);
    if (r.ok) setHistory(r.value);
    return r.ok ? r.value : [];
  }, []);
  const refresh = useCallback(async (id: string) => {
    const r = await getAgentRun(id);
    if (r.ok) setRun(r.value);
  }, []);

  // First open: usage, history, and pick up a run still working (opened in another tab or before a reload).
  useEffect(() => {
    if (!open || loaded.current) return;
    loaded.current = true;
    void loadUsage();
    void loadHistory().then((rows) => { const live = rows.find((x) => x.status === 'running'); if (live) void refresh(live.id); });
  }, [open, loadUsage, loadHistory, refresh]);

  useEffect(() => {
    if (!runId || !running) return undefined;
    const off = watchAgentRun(runId, () => { void refresh(runId); });
    const t = setInterval(() => { void refresh(runId); }, POLL_MS);
    return () => { off(); clearInterval(t); };
  }, [runId, running, refresh]);

  // When a run ends: tasks left and the history change.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) { void loadUsage(); void loadHistory(); }
    wasRunning.current = running;
  }, [running, loadUsage, loadHistory]);

  const start = useCallback(async (task: string): Promise<boolean> => {
    setStarting(true);
    setStartError('');
    const r = await startAgentRun(task);
    setStarting(false);
    if (!r.ok) {
      setStartError(refusalLine(r.code, r.status, r.message));
      void loadUsage();
      return false;
    }
    setRun(r.value);
    void loadHistory();
    return true;
  }, [loadUsage, loadHistory]);

  const stop = useCallback(async () => {
    if (!runId) return;
    setStopping(true);
    const r = await stopAgentRun(runId);
    setStopping(false);
    if (r.ok) setRun(r.value);
  }, [runId]);

  return {
    usage, usageError, run, history, starting, stopping, startError, running,
    start, stop, clearError: () => setStartError(''),
    openRun: (id: string) => { void refresh(id); },
    newTask: () => { setRun(null); setStartError(''); },
    reload: () => (runId ? refresh(runId) : Promise.resolve()),
    loadUsage,
  };
}

export type AskCue = ReturnType<typeof useAskCue>;
