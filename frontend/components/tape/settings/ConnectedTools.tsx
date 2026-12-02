'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { BTN_DANGER_SM, BTN_SECONDARY, INPUT } from '../ui';
import { AvailabilityChip } from '../states/Availability';
import { Group, Switch } from './parts';
import { LinesSkeleton } from '../states/Skeleton';
import { connectTool, disconnectTool, getLinearTeams, getTools, patchTool } from '@/lib/connectors/api';
import { logLine, phaseOf, returnLine, toolLine, type LogView, type ToolView } from '@/lib/connectors/tools';

/**
 * Settings > Connected tools: the work tools the meeting agent acts in, per
 * person. Pattern from Linear's integrations page and Granola's/Fathom's
 * "Integrations": one row per tool with what it does, one Connect button,
 * and once connected who it is and where things land, with Disconnect asked
 * once inline. Tools without OAuth keys on this server say "not set up", and
 * tools Cue cannot act in yet say "Not available yet" (no dead buttons, never
 * shown as connected). Autopilot is per tool and off by default (the AI-worker
 * rule: you approve, or you turn on autopilot). Recent activity is the audit
 * log, newest first.
 */

function useTools() {
  const [tools, setTools] = useState<ToolView[] | null>(null);
  const [log, setLog] = useState<LogView[]>([]);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    const r = await getTools();
    if (r.ok) { setTools(r.value.tools); setLog(r.value.log); setError(''); } else setError(r.message);
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { tools, log, error, reload, setTools };
}

function TeamPicker({ t, onSaved }: { t: ToolView; onSaved: (tools: ToolView[]) => void }) {
  const [teams, setTeams] = useState<Array<{ id: string; name: string }> | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let alive = true;
    void getLinearTeams().then((r) => { if (!alive) return; if (r.ok) setTeams(r.value); else setProblem(r.message); });
    return () => { alive = false; };
  }, []);
  const pick = async (teamId: string) => {
    const r = await patchTool(t.tool, { teamId });
    if (r.ok) onSaved(r.value); else setProblem(r.message);
  };
  if (problem) return <p className="text-[14px] text-[#4A4E55]">{problem}</p>;
  if (!teams) return <p className="text-[14px] text-[#6B6F76]">Loading teams…</p>;
  return (
    <label className="flex items-center gap-2 text-[14px]">
      <span className="text-[#4A4E55]">Issues go to</span>
      <select value={t.connection?.target?.id ?? ''} onChange={(e) => { void pick(e.target.value); }} className={`${INPUT} w-auto py-1.5`} data-testid="linear-team">
        {!t.connection?.target && <option value="">Pick a team</option>}
        {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
      </select>
    </label>
  );
}

function Connected({ t, onSaved, onGone }: { t: ToolView; onSaved: (tools: ToolView[]) => void; onGone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const c = t.connection;
  if (!c) return null;
  const remove = async () => {
    setBusy(true);
    const r = await disconnectTool(t.tool);
    setBusy(false);
    if (r.ok) onGone(); else { setProblem(r.message); setAsking(false); }
  };
  const autopilot = async (on: boolean) => {
    const r = await patchTool(t.tool, { autopilot: on });
    if (r.ok) onSaved(r.value); else setProblem(r.message);
  };
  const hint = t.tool === 'linear' ? 'After a meeting you hosted, make issues for your own action items without asking.' : 'After a meeting you hosted, post the recap without asking.';
  return (
    <div className="space-y-3 border-t border-[#E3E5E8] px-5 py-4">
      {t.tool === 'linear' && c.status === 'connected' && <TeamPicker t={t} onSaved={onSaved} />}
      {c.status === 'connected' && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="min-w-0 max-w-[460px]"><span className="block text-[15px] font-medium">Autopilot</span><span className="block text-[14px] text-[#4A4E55]">{hint}</span></span>
          <Switch label={`${t.name} autopilot`} on={c.autopilot} onChange={(v) => { void autopilot(v); }} />
        </div>
      )}
      {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {asking
          ? <>
              <span className="text-[14px]">Disconnect {t.name}? Cue tells {t.name} to forget its access.</span>
              <button type="button" onClick={() => { void remove(); }} disabled={busy} className={BTN_DANGER_SM}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Disconnect</button>
              <button type="button" autoFocus onClick={() => setAsking(false)} className={BTN_SECONDARY}>Keep</button>
            </>
          : <button type="button" onClick={() => setAsking(true)} className={BTN_SECONDARY} data-testid={`tool-disconnect-${t.tool}`}>Disconnect</button>}
      </div>
    </div>
  );
}

function ToolRow({ t, onSaved, onGone }: { t: ToolView; onSaved: (tools: ToolView[]) => void; onGone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const phase = phaseOf(t);
  const start = async () => {
    setBusy(true); setProblem('');
    const r = await connectTool(t.tool, 'settings');
    if (r.ok) { window.location.assign(r.value); return; }
    setBusy(false); setProblem(r.message);
  };
  return (
    <li data-testid={`tool-${t.tool}`} data-phase={phase}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
        <div className="min-w-0 max-w-[480px]">
          <p className="text-[15px] font-medium">{t.name}</p>
          <p className="mt-0.5 text-[14px] leading-snug text-[#4A4E55]">{toolLine(t)}</p>
          {problem && <p role="alert" className="mt-1 text-[14px] text-[#C42A14]">{problem}</p>}
        </div>
        {(phase === 'connect' || phase === 'reconnect') && (
          <button type="button" onClick={() => { void start(); }} disabled={busy} className={BTN_SECONDARY} data-testid={`tool-connect-${t.tool}`}>
            {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}{phase === 'reconnect' ? 'Reconnect' : 'Connect'}
          </button>
        )}
        {(phase === 'not-set-up' || phase === 'not-built') && <AvailabilityChip state={phase === 'not-set-up' ? 'soon' : 'not-available'} />}
      </div>
      {t.connection && <Connected t={t} onSaved={onSaved} onGone={onGone} />}
    </li>
  );
}

function ReturnNote({ names }: { names: Record<string, string> }) {
  const params = useSearchParams();
  const line = returnLine({ tool: params.get('tool'), connected: params.get('connected'), name: params.get('name'), error: params.get('error') }, names);
  if (!line) return null;
  return <p role={line.ok ? 'status' : 'alert'} className="rounded-[14px] bg-[#F6F7F8] px-4 py-3 text-[15px]" data-testid="tool-return">{line.text}</p>;
}

export function ConnectedTools() {
  const { tools, log, error, reload, setTools } = useTools();
  if (!tools) {
    return error
      ? <p role="alert" className="text-[15px] text-[#4A4E55]">{error} <button type="button" onClick={() => { void reload(); }} className="underline underline-offset-2">Try again</button></p>
      : <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading connected tools" lines={4} /></div>;
  }
  const names = Object.fromEntries(tools.map((t) => [t.tool, t.name]));
  return (
    <div className="space-y-8" data-testid="connected-tools">
      <ReturnNote names={names} />
      <Group title="Meeting tools">
        <ul className="divide-y divide-[#E3E5E8]">
          {tools.map((t) => <ToolRow key={t.tool} t={t} onSaved={setTools} onGone={() => { void reload(); }} />)}
        </ul>
      </Group>
      <p className="text-[14px] text-[#4A4E55]">Connections are yours alone: the meeting agent acts as you, and only after you approve each action (or turn on autopilot for a tool). Cue reads only your name and teams in Linear, and posts to Slack only in the channel you picked.</p>
      {log.length > 0 && (
        <Group title="Recent activity">
          <ul className="divide-y divide-[#E3E5E8]" data-testid="tool-log">
            {log.map((l) => (
              <li key={`${l.at}-${l.event}-${l.detail ?? ''}`} className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-2.5 text-[14px]">
                <span className="min-w-0 break-words">{logLine(l, names)}</span>
                <time dateTime={l.at} className="shrink-0 text-[13px] text-[#6B6F76]">{new Date(l.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
              </li>
            ))}
          </ul>
        </Group>
      )}
    </div>
  );
}
