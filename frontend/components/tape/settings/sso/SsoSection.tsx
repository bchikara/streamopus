'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { loadWorkspaces, type WorkspaceSummary } from '@/lib/workspaces/api';
import { getSso, setEnabled, removeConnection, type SsoProtocol, type SsoState } from '@/lib/sso/api';
import type { Result } from '@/lib/developer/api';
import { LoadFailed } from '../../states/LoadFailed';
import { LinesSkeleton } from '../../states/Skeleton';
import { ConfirmIdentity, useSudo } from '../developer/ConfirmIdentity';
import { Group, Row, Switch } from '../parts';
import { BTN_SECONDARY, CHIP, SEGMENT, SEGMENTED } from '../../ui';
import { ConnectionForm, TestRow } from './SsoConnection';
import { SsoDomains } from './SsoDomains';
import { SamlForm } from './SamlForm';
import { ScimSection } from './ScimSection';

/**
 * Settings > Single sign-on (adv-sso), owners and admins; only the owner
 * changes it. WorkOS's Admin Portal and Okta's app setup: one page walks the
 * steps in order, each with a done tick, and the switch that turns SSO on
 * stays off until a test sign-in passed and a domain is verified, so a broken
 * setup never locks the team out (GitHub refuses to enforce SAML before a
 * test the same way). Domains follow Slack's and Linear's domain
 * verification (a TXT record to copy, then Verify). Who may sign in is a
 * security change: each save asks for the password in place (sudo), never a
 * separate page. Results show where the action was; failures stay on screen.
 * Protocol first (Okta's app wizard: OIDC or SAML 2.0, one segmented choice);
 * SCIM provisioning sits under the steps as its own section.
 */

export interface SsoActions {
  ws: string;
  /** Runs a call that may need the password; on success the page shows the new state. */
  act: (call: (password?: string) => Promise<Result<SsoState>>) => Promise<boolean>;
  busy: boolean;
  problem: string;
}

function Step({ done, title, children }: { done: boolean; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold">
        {done ? <CheckCircle2 size={18} aria-hidden className="text-black" /> : <Circle size={18} aria-hidden className="text-[#6B6F76]" />}
        {title}{done && <span className="sr-only"> (done)</span>}
      </h3>
      {children}
    </section>
  );
}

function useSsoActions(ws: string, setState: (s: SsoState) => void): SsoActions & { sudo: ReturnType<typeof useSudo>; confirm: () => void } {
  const sudo = useSudo();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState<((password?: string) => Promise<Result<SsoState>>) | null>(null);
  const act = useCallback(async (call: (password?: string) => Promise<Result<SsoState>>): Promise<boolean> => {
    setBusy(true); setProblem('');
    const r = await sudo.run(call);
    setBusy(false);
    if (!r) { setPending(() => call); return false; }
    setPending(null);
    if (r.ok) { setState(r.value); return true; }
    setProblem(r.message);
    return false;
  }, [sudo, setState]);
  const confirm = useCallback(() => { if (pending) void act(pending); }, [pending, act]);
  return { ws, act, busy, problem, sudo, confirm };
}

function TurnOn({ s, a }: { s: SsoState; a: SsoActions }) {
  const c = s.connection;
  const ready = Boolean(c?.testedAt) && s.domains.some((d) => d.verified);
  const hint = !c ? 'Set up the connection first.' : !c.testedAt ? 'Run a test sign-in first.' : !ready ? 'Verify a domain first.'
    : 'People on your verified domains can use "Sign in with SSO". New people join with the default role.';
  return (
    <Group>
      <Row title="Single sign-on" hint={hint}>
        <Switch label="Single sign-on" on={Boolean(c?.enabled)} disabled={!s.canEdit || a.busy || (!c?.enabled && !ready)}
          onChange={(on) => void a.act((p) => setEnabled(a.ws, on, p))} />
      </Row>
    </Group>
  );
}

function ProtocolPick({ value, onChange, off }: { value: SsoProtocol; onChange: (p: SsoProtocol) => void; off: boolean }) {
  return (
    <div role="radiogroup" aria-label="Protocol" className={`${SEGMENTED} w-fit`}>
      {(['oidc', 'saml'] as SsoProtocol[]).map((p) => (
        <button key={p} type="button" role="radio" aria-checked={value === p} disabled={off} onClick={() => onChange(p)} className={SEGMENT} data-testid={`sso-protocol-${p}`}>
          {p === 'oidc' ? 'OpenID Connect' : 'SAML 2.0'}
        </button>
      ))}
    </div>
  );
}

function SsoPage({ ws }: { ws: WorkspaceSummary }) {
  const data = useApiData(`sso:${ws.id}`, async () => { const r = await getSso(ws.id); if (!r.ok) throw new Error(r.message); return r.value; });
  const [state, setState] = useState<SsoState | null>(null);
  useEffect(() => { if (data.data) setState(data.data); }, [data.data]);
  const a = useSsoActions(ws.id, setState);
  const [picked, setPicked] = useState<SsoProtocol | null>(null);
  if (data.error && !state) return <LoadFailed error={data.error} what="single sign-on" onRetry={data.retry} />;
  if (!state) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading single sign-on" lines={5} /></div>;
  const c = state.connection;
  const protocol: SsoProtocol = picked ?? c?.protocol ?? 'oidc';
  return (
    <div className="space-y-8" data-testid="sso-settings">
      {!state.canEdit && <p className="rounded-[20px] bg-[#F6F7F8] px-5 py-4 text-[15px] text-[#4A4E55]">Only the workspace owner can change single sign-on.</p>}
      <ConfirmIdentity sudo={a.sudo} onConfirm={a.confirm} busy={a.busy} back="/dashboard/settings?s=sso" what="To change single sign-on" />
      {a.problem && <p role="alert" className="rounded-[12px] border-[1.5px] border-[#FF3B1F] bg-white px-3 py-2 text-[14px] text-black">{a.problem}</p>}
      <Step done={Boolean(c)} title="1. Connect your identity provider">
        <ProtocolPick value={protocol} onChange={setPicked} off={!state.canEdit} />
        {c && c.protocol !== protocol && <p className="text-[13px] text-[#4A4E55]">Saving switches this workspace to {protocol === 'saml' ? 'SAML' : 'OpenID Connect'}; it needs a new test sign-in before it is on again.</p>}
        {protocol === 'saml' ? <SamlForm s={state} a={a} /> : <ConnectionForm s={state} a={a} />}
      </Step>
      <Step done={Boolean(c?.testedAt)} title="2. Test sign-in"><TestRow s={state} a={a} /></Step>
      <Step done={state.domains.some((d) => d.verified)} title="3. Verify your email domain"><SsoDomains s={state} a={a} /></Step>
      <Step done={Boolean(c?.enabled)} title="4. Turn it on"><TurnOn s={state} a={a} /></Step>
      <div className="space-y-2 text-[13px] text-[#4A4E55]">
        <p>The owner can always sign in with their password, even when single sign-on is required, so a provider outage never locks the team out.</p>
        {c && state.canEdit && (
          <button type="button" className={BTN_SECONDARY} disabled={a.busy} onClick={() => void a.act((p) => removeConnection(a.ws, p))}>
            {a.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Remove single sign-on
          </button>
        )}
      </div>
      <section className="space-y-3">
        <h3 className="text-[15px] font-semibold">Automatic provisioning (SCIM)</h3>
        <p className="text-[14px] text-[#4A4E55]">Let Okta or Microsoft Entra ID add, update and turn off people for you.</p>
        <ScimSection ws={ws.id} verified={state.domains.filter((d) => d.verified).length} />
      </section>
      {c && <p className="text-[13px] text-[#6B6F76]"><span className={CHIP}>{c.enabled ? 'On' : 'Off'}</span> Every change here is in the audit log.</p>}
    </div>
  );
}

export function SsoSection() {
  const list = useApiData('workspaces', loadWorkspaces);
  if (list.error && !list.data) return <LoadFailed error={list.error} what="your workspace" onRetry={list.retry} />;
  if (!list.data) return null;
  const ws = list.data.workspaces.find((w) => w.id === list.data!.current);
  if (!ws) return null;
  if (ws.personal) return <p className="rounded-[20px] bg-[#F6F7F8] px-5 py-4 text-[15px] text-[#4A4E55]">Single sign-on is for team workspaces. Switch to your team, or make one in Team.</p>;
  if (ws.role !== 'owner' && ws.role !== 'admin') return <p className="rounded-[20px] bg-[#F6F7F8] px-5 py-4 text-[15px] text-[#4A4E55]">Only the workspace owner and admins can see single sign-on.</p>;
  return <SsoPage key={ws.id} ws={ws} />;
}
