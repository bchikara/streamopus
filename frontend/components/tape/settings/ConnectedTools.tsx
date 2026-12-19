'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { BTN_DANGER_SM, BTN_SECONDARY, INPUT } from '../ui';
import { AvailabilityChip } from '../states/Availability';
import { Group, Switch } from './parts';
import { LinesSkeleton } from '../states/Skeleton';
import { connectTool, disconnectTool, getTargets, getTools, patchTool } from '@/lib/connectors/api';
import {
  autopilotHint, disconnectLine, emptyTargets, groupTargets, logLine, phaseOf, returnLine, toolLine, type LogView, type Target, type ToolView,
} from '@/lib/connectors/tools';

/**
 * Settings > Meeting tools: the work tools the meeting agent acts in, per
 * person. Pattern from Linear's integrations page and Granola's/Fathom's
 * "Integrations": one row per tool with what it does, one Connect button,
 * and once connected who it is and where things land, with Disconnect asked
 * once inline. Tools without OAuth keys on this server say "not set up", and
 * tools Cue cannot act in yet say "Not available yet" (no dead buttons, never
 * shown as connected). Autopilot is per tool and off by default (the AI-worker
 * rule: you approve, or you turn on autopilot). Recent activity is the audit
 * log, newest first.
 *
 * Where actions land (TargetPicker): Linear's integration settings put the
 * default team or channel as one inline select on the integration's own row,
 * saved on change; Zapier's action steps fill one dropdown from the connected
 * account, grouped by its parent (site, workspace), and when the list is
 * empty say how to get something into it (for Notion: share pages with Cue,
 * which only Notion's own page does). So: one grouped select per tool, no
 * wizard, no cascading site-then-project selects, a quiet "Saved" after a
 * change, and the empty and failed states in plain words. Calendar has no
 * picker: calendar.events cannot list calendars, so events go to the primary.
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

function TargetPicker({ t, onSaved }: { t: ToolView; onSaved: (tools: ToolView[]) => void }) {
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [problem, setProblem] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const load = useCallback(async () => {
    setProblem(''); setTargets(null);
    const r = await getTargets(t.tool);
    if (r.ok) setTargets(r.value); else setProblem(r.message);
  }, [t.tool]);
  useEffect(() => { void load(); }, [load]);
  const pick = async (targetId: string) => {
    if (!targetId) return;
    setState('saving'); setProblem('');
    const r = await patchTool(t.tool, { targetId });
    if (r.ok) { setState('saved'); onSaved(r.value); } else { setState('idle'); setProblem(r.message); }
  };
  const label = t.tool === 'linear' || t.tool === 'jira' ? 'Issues go to' : t.tool === 'asana' ? 'Tasks go to' : 'Recaps go to';
  if (problem && !targets) return <p className="text-[14px] text-[#4A4E55]">{problem} <button type="button" onClick={() => { void load(); }} className="underline underline-offset-2">Try again</button></p>;
  if (!targets) return <p className="text-[14px] text-[#6B6F76]">Loading {t.targetLabel.toLowerCase()}s from {t.name}…</p>;
  if (!targets.length) return <p className="text-[14px] text-[#4A4E55]" data-testid={`target-empty-${t.tool}`}>{emptyTargets(t)}</p>;
  const current = targets.some((x) => x.id === t.connection?.target?.id) ? t.connection?.target?.id ?? '' : '';
  return (
    <div className="space-y-1">
      <label className="flex flex-wrap items-center gap-2 text-[14px]">
        <span className="text-[#4A4E55]">{label}</span>
        <select value={current} onChange={(e) => { void pick(e.target.value); }} disabled={state === 'saving'} className={`${INPUT} w-auto max-w-full py-1.5`} data-testid={`target-${t.tool}`}>
          {!current && <option value="">Pick a {t.targetLabel.toLowerCase()}</option>}
          {groupTargets(targets).map((g) => (g.group
            ? <optgroup key={g.group} label={g.group}>{g.items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
            : g.items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)))}
        </select>
        {state === 'saving' && <Loader2 size={14} className="animate-spin" aria-label="Saving" />}
        {state === 'saved' && <span role="status" className="text-[13px] text-[#4A4E55]">Saved</span>}
      </label>
      {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
    </div>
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
    // A plan refusal (Creator, or read-only) opens the one upgrade dialog (lib/billing/paywall.ts); no red line here too.
    if (r.ok) onSaved(r.value); else if (r.code !== 'plan-feature' && r.code !== 'read-only') setProblem(r.message);
  };
  const hint = autopilotHint(t);
  const picker = t.picker ?? t.tool === 'linear';
  return (
    <div className="space-y-3 border-t border-[#E3E5E8] px-5 py-4">
      {picker && c.status === 'connected' && <TargetPicker t={t} onSaved={onSaved} />}
      {t.tool === 'google-calendar' && c.status === 'connected' && <p className="text-[14px] text-[#4A4E55]">Drafts go to your primary calendar as tentative events. Nobody is invited until you send it from Google Calendar.</p>}
      {c.status === 'connected' && hint && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="min-w-0 max-w-[460px]"><span className="block text-[15px] font-medium">Autopilot</span><span className="block text-[14px] text-[#4A4E55]">{hint}</span></span>
          <Switch label={`${t.name} autopilot`} on={c.autopilot} onChange={(v) => { void autopilot(v); }} />
        </div>
      )}
      {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {asking
          ? <>
              <span className="text-[14px]">{disconnectLine(t)}</span>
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
      <p className="text-[14px] text-[#4A4E55]">Connections are yours alone: the meeting agent acts as you, and only after you approve each action (or turn on autopilot for a tool). Cue reads only what it needs to show you where things can go (your teams, projects, and the Notion pages you shared), posts to Slack only in the channel you picked, and never invites anyone to a calendar event by itself.</p>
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
