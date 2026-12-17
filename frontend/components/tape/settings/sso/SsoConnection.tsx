'use client';

import { useState } from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import {
  PROVIDER_LABEL, ROLE_LABEL, saveConnection, startTest, type ConnectionInput, type MfaPolicy, type SsoProvider, type SsoRole, type SsoState,
} from '@/lib/sso/api';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../../ui';
import type { SsoActions } from './SsoSection';

/**
 * Step 1 and 2 of Settings > Single sign-on: the provider's details and the
 * test sign-in. Okta's and WorkOS's setup order: the address to paste into
 * the provider comes first with a copy button, then the three values the
 * provider gives back. The secret is never shown again; leaving it empty
 * keeps the saved one.
 */

const PROVIDERS: SsoProvider[] = ['okta', 'entra', 'google', 'oidc'];
const ISSUER_HINT: Record<SsoProvider, string> = {
  okta: 'https://your-org.okta.com (or your custom authorization server)',
  entra: 'https://login.microsoftonline.com/<tenant id>/v2.0',
  google: 'https://accounts.google.com (fixed)',
  oidc: 'https://idp.example.com',
  saml: '',
};

export function CopyField({ label, value, testId }: { label: string; value: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(value); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { setCopied(false); } };
  return (
    <div className="space-y-1">
      <span className="text-[13px] font-medium">{label}</span>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-[10px] bg-[#F6F7F8] px-3 py-2 text-[13px]" data-testid={testId}>{value}</code>
        <button type="button" onClick={() => void copy()} className={BTN_SECONDARY} aria-label={`Copy ${label}`}>
          {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

function initial(s: SsoState): ConnectionInput {
  const c = s.connection?.protocol === 'saml' ? null : s.connection;
  return { provider: c?.provider ?? 'okta', issuer: c?.issuer ?? '', clientId: c?.clientId ?? '', clientSecret: '', defaultRole: c?.defaultRole ?? 'viewer', mfaPolicy: c?.mfaPolicy ?? 'ask' };
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-[13px] font-medium">{label}</span>
      {children}
      {hint && <span className="block text-[12px] text-[#6B6F76]">{hint}</span>}
    </label>
  );
}

export function ConnectionForm({ s, a }: { s: SsoState; a: SsoActions }) {
  const [v, setV] = useState<ConnectionInput>(() => initial(s));
  const set = (patch: Partial<ConnectionInput>) => setV((cur) => ({ ...cur, ...patch }));
  const off = !s.canEdit;
  const save = (e: React.FormEvent) => { e.preventDefault(); void a.act((p) => saveConnection(a.ws, v, p)).then((ok) => { if (ok) set({ clientSecret: '' }); }); };
  return (
    <form onSubmit={save} className={`${LIST_CARD} space-y-4 p-5`} data-testid="sso-connection">
      <CopyField label="Sign-in redirect URI (paste into your provider)" value={s.redirectUri} testId="sso-redirect-uri" />
      <div role="radiogroup" aria-label="Identity provider" className={`${SEGMENTED} w-fit flex-wrap`}>
        {PROVIDERS.map((p) => <button key={p} type="button" role="radio" aria-checked={v.provider === p} disabled={off} onClick={() => set({ provider: p })} className={SEGMENT}>{PROVIDER_LABEL[p]}</button>)}
      </div>
      <Field label="Issuer" hint={s.fakeIssuer ? `Test provider: ${s.fakeIssuer}` : ISSUER_HINT[v.provider]}>
        <input className={INPUT} value={v.provider === 'google' ? 'https://accounts.google.com' : v.issuer} disabled={off || v.provider === 'google'} onChange={(e) => set({ issuer: e.target.value })} placeholder={ISSUER_HINT[v.provider]} data-testid="sso-issuer" />
      </Field>
      <Field label="Client ID"><input className={INPUT} value={v.clientId} disabled={off} onChange={(e) => set({ clientId: e.target.value })} autoComplete="off" data-testid="sso-client-id" /></Field>
      <Field label="Client secret" hint={s.connection?.protocol !== 'saml' && s.connection?.hasSecret ? 'Saved. Leave empty to keep it.' : undefined}>
        <input className={INPUT} type="password" value={v.clientSecret} disabled={off} onChange={(e) => set({ clientSecret: e.target.value })} autoComplete="new-password" data-testid="sso-client-secret" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="New people join as" hint="Added to the workspace the first time they sign in.">
          <select className={INPUT} value={v.defaultRole} disabled={off} onChange={(e) => set({ defaultRole: e.target.value as SsoRole })} data-testid="sso-default-role">
            {(['viewer', 'editor', 'admin'] as SsoRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </Field>
        <Field label="Two-step sign-in after SSO" hint="Trust the provider only if it requires MFA for everyone.">
          <select className={INPUT} value={v.mfaPolicy} disabled={off} onChange={(e) => set({ mfaPolicy: e.target.value as MfaPolicy })}>
            <option value="ask">Ask for the Cue code (people with two-step on)</option>
            <option value="trust-idp">Skip it when the provider did MFA</option>
          </select>
        </Field>
      </div>
      {!off && (
        <div className="flex justify-end">
          <button type="submit" className={BTN_PRIMARY_SM} disabled={a.busy} data-testid="sso-save">{a.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Save connection</button>
        </div>
      )}
    </form>
  );
}

export function TestRow({ s, a }: { s: SsoState; a: SsoActions }) {
  const [problem, setProblem] = useState('');
  const c = s.connection;
  const go = async () => {
    setProblem('');
    const r = await startTest(a.ws);
    if (r.ok) window.location.assign(r.value); else setProblem(r.message);
  };
  return (
    <div className={`${LIST_CARD} flex flex-wrap items-center justify-between gap-3 p-5`}>
      <p className="max-w-[460px] text-[14px] text-[#4A4E55]">
        {!c ? 'Save the connection first.' : c.testedAt ? `Worked on ${new Date(c.testedAt).toLocaleString()}.` : 'Sign in through your provider once to prove the setup works. You come back here.'}
      </p>
      {c && s.canEdit && <button type="button" className={BTN_SECONDARY} onClick={() => void go()} data-testid="sso-test">{c.testedAt ? 'Test again' : 'Test sign-in'}</button>}
      {problem && <p role="alert" className="w-full text-[14px] text-black">{problem}</p>}
    </div>
  );
}
