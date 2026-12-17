'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { PROVIDER_LABEL, ROLE_LABEL, refreshSaml, saveSaml, type MfaPolicy, type SamlInput, type SsoProvider, type SsoRole, type SsoState } from '@/lib/sso/api';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../../ui';
import { CopyField, Field } from './SsoConnection';
import { SamlCerts } from './SamlCerts';
import type { SsoActions } from './SsoSection';

/**
 * Step 1 for SAML 2.0. WorkOS Admin Portal's order: the three values to paste
 * into the IdP come first, each with Copy; then the IdP's side, by its
 * metadata (pasted XML or its address, the way Okta and Entra hand it out)
 * or typed by hand as the fallback. Certificates are a list with fingerprint
 * and expiry (GitHub's organization SAML): rotation adds the new one before
 * removing the old, so sign-in never breaks (SamlCerts.tsx).
 */

type Source = 'xml' | 'url' | 'manual';
const SOURCES: Array<{ id: Source; label: string }> = [{ id: 'xml', label: 'Paste metadata' }, { id: 'url', label: 'Metadata URL' }, { id: 'manual', label: 'Enter manually' }];
const PROVIDERS: SsoProvider[] = ['okta', 'entra', 'google', 'saml'];

interface Draft { provider: SsoProvider; defaultRole: SsoRole; mfaPolicy: MfaPolicy; xml: string; url: string; entityId: string; ssoUrl: string; cert: string }

function initial(s: SsoState): Draft {
  const c = s.connection?.protocol === 'saml' ? s.connection : null;
  return {
    provider: c?.provider ?? 'okta', defaultRole: c?.defaultRole ?? 'viewer', mfaPolicy: c?.mfaPolicy ?? 'ask',
    xml: '', url: c?.saml?.metadataUrl ?? '', entityId: c?.saml?.entityId ?? '', ssoUrl: c?.saml?.ssoUrl ?? '', cert: '',
  };
}

function bodyOf(v: Draft, source: Source, s: SsoState): SamlInput {
  const base = { provider: v.provider, defaultRole: v.defaultRole, mfaPolicy: v.mfaPolicy };
  if (source === 'xml') return { ...base, metadataXml: v.xml };
  if (source === 'url') return { ...base, metadataUrl: v.url.trim() };
  const kept = s.connection?.saml?.certs.map((c) => c.pem) ?? [];
  return { ...base, entityId: v.entityId.trim(), ssoUrl: v.ssoUrl.trim(), certs: v.cert.trim() ? [...kept, v.cert.trim()] : kept };
}

function SourceFields({ source, v, set, off, s }: { source: Source; v: Draft; set: (p: Partial<Draft>) => void; off: boolean; s: SsoState }) {
  if (source === 'xml') {
    return (
      <Field label="Identity provider metadata (XML)" hint="Okta: Sign On > SAML Signing Certificates > View IdP metadata. Entra: Single sign-on > Federation Metadata XML.">
        <textarea className={`${INPUT} min-h-[120px] font-mono text-[12px]`} value={v.xml} disabled={off} onChange={(e) => set({ xml: e.target.value })} spellCheck={false} data-testid="saml-metadata-xml" />
      </Field>
    );
  }
  if (source === 'url') {
    const hint = s.fakeSaml ? `Test provider: ${s.fakeSaml.entityId}/metadata` : 'Okta\'s "Metadata URL" or Entra\'s "App Federation Metadata Url".';
    return <Field label="Metadata URL" hint={hint}><input className={INPUT} value={v.url} disabled={off} onChange={(e) => set({ url: e.target.value })} placeholder="https://acme.okta.com/app/.../sso/saml/metadata" data-testid="saml-metadata-url" /></Field>;
  }
  return (
    <>
      <Field label="Identity provider entity ID (issuer)"><input className={INPUT} value={v.entityId} disabled={off} onChange={(e) => set({ entityId: e.target.value })} data-testid="saml-entity-id" /></Field>
      <Field label="Sign-on URL (HTTP-Redirect)"><input className={INPUT} value={v.ssoUrl} disabled={off} onChange={(e) => set({ ssoUrl: e.target.value })} data-testid="saml-sso-url" /></Field>
      <Field label="Add a signing certificate" hint="PEM, beginning -----BEGIN CERTIFICATE-----. Saved certificates are listed below.">
        <textarea className={`${INPUT} min-h-[90px] font-mono text-[12px]`} value={v.cert} disabled={off} onChange={(e) => set({ cert: e.target.value })} spellCheck={false} data-testid="saml-cert" />
      </Field>
    </>
  );
}

function SpValues({ s }: { s: SsoState }) {
  if (!s.sp) return <p className="rounded-[14px] bg-[#F6F7F8] px-4 py-3 text-[14px] text-[#4A4E55]">SAML is not available on this server yet.</p>;
  return (
    <div className="space-y-3">
      <CopyField label="Single sign-on URL / ACS URL (paste into your provider)" value={s.sp.acsUrl} testId="saml-acs-url" />
      <CopyField label="Audience URI / SP entity ID" value={s.sp.entityId} testId="saml-sp-entity" />
      <CopyField label="SP metadata URL (if your provider imports it)" value={s.sp.metadataUrl} />
    </div>
  );
}

function Options({ v, set, off }: { v: Draft; set: (p: Partial<Draft>) => void; off: boolean }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="New people join as" hint="Added the first time they sign in, or when your provider provisions them.">
        <select className={INPUT} value={v.defaultRole} disabled={off} onChange={(e) => set({ defaultRole: e.target.value as SsoRole })}>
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
  );
}

export function SamlForm({ s, a }: { s: SsoState; a: SsoActions }) {
  const [v, setV] = useState<Draft>(() => initial(s));
  const saml = s.connection?.protocol === 'saml' ? s.connection.saml : null;
  const [source, setSource] = useState<Source>(saml ? 'manual' : 'url');
  const set = (patch: Partial<Draft>) => setV((cur) => ({ ...cur, ...patch }));
  const off = !s.canEdit || !s.sp;
  const save = (e: React.FormEvent) => { e.preventDefault(); void a.act((p) => saveSaml(a.ws, bodyOf(v, source, s), p)).then((ok) => { if (ok) set({ xml: '', cert: '' }); }); };
  return (
    <form onSubmit={save} className={`${LIST_CARD} space-y-4 p-5`} data-testid="saml-connection">
      <SpValues s={s} />
      <div role="radiogroup" aria-label="Identity provider" className={`${SEGMENTED} w-fit flex-wrap`}>
        {PROVIDERS.map((p) => <button key={p} type="button" role="radio" aria-checked={v.provider === p} disabled={off} onClick={() => set({ provider: p })} className={SEGMENT}>{PROVIDER_LABEL[p]}</button>)}
      </div>
      <div role="radiogroup" aria-label="How to add your provider" className={`${SEGMENTED} w-fit flex-wrap`}>
        {SOURCES.map((o) => <button key={o.id} type="button" role="radio" aria-checked={source === o.id} disabled={off} onClick={() => setSource(o.id)} className={SEGMENT} data-testid={`saml-source-${o.id}`}>{o.label}</button>)}
      </div>
      <SourceFields source={source} v={v} set={set} off={off} s={s} />
      {saml && <SamlCerts certs={saml.certs} s={s} a={a} />}
      <Options v={v} set={set} off={off} />
      {!off && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {saml?.metadataUrl && <button type="button" className={BTN_SECONDARY} disabled={a.busy} onClick={() => void a.act((p) => refreshSaml(a.ws, p))}>Read metadata again</button>}
          <button type="submit" className={BTN_PRIMARY_SM} disabled={a.busy} data-testid="saml-save">{a.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Save SAML connection</button>
        </div>
      )}
    </form>
  );
}
