'use client';

import { useState } from 'react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, SEGMENT, SEGMENTED } from '../../ui';
import { createKey, type KeyList } from '@/lib/developer/api';
import { EXPIRY_LABEL, SCOPE_GROUPS, scopeAllowed } from '@/lib/developer/view';
import { SecretOnce } from './SecretOnce';
import { ConfirmIdentity, useSudo } from './ConfirmIdentity';

/**
 * New API key: name, who it is for, permissions, expiry; then the key once.
 * Stripe's restricted-key form (permissions grouped read / write, nothing
 * ticked that the person may not give) and Vercel's token form (expiry picked
 * up front, 90 days by default). The key appears in the same dialog after
 * creating and is never shown again; the list only ever has prefix + last four.
 * Making a key needs sudo mode (ConfirmIdentity: GitHub's pattern, asked in
 * place only when the server wants it).
 */

type Expiry = number | 'never';

function Permissions({ me, picked, toggle }: { me: KeyList; picked: string[]; toggle: (id: string) => void }) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-[14px] font-medium">Permissions</legend>
      {SCOPE_GROUPS.map((g) => (
        <div key={g.title}>
          <p className="mb-1 text-[13px] font-medium uppercase tracking-wide text-[#6B6F76]">{g.title}</p>
          <div className="grid gap-1 sm:grid-cols-2">
            {g.scopes.map((s) => {
              const allowed = scopeAllowed(s, me);
              return (
                <label key={s.id} className={`flex items-center gap-2 rounded-[10px] px-2 py-1.5 text-[14px] ${allowed ? 'hover:bg-[#F6F7F8]' : 'text-[#9A9EA5]'}`}>
                  <input type="checkbox" checked={picked.includes(s.id)} disabled={!allowed} onChange={() => toggle(s.id)} className="h-4 w-4 accent-black" />
                  <span>{s.label}</span>
                  <code className="ml-auto font-mono text-[12px] text-[#6B6F76]">{s.id}</code>
                </label>
              );
            })}
          </div>
        </div>
      ))}
      {!me.canWrite && <p className="text-[13px] text-[#4A4E55]">You are a viewer here, so your keys can read only.</p>}
    </fieldset>
  );
}

function Form({ me, onMade }: { me: KeyList; onMade: (secret: string) => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'personal' | 'workspace'>('personal');
  const [picked, setPicked] = useState<string[]>(['shows:read', 'recordings:read', 'clips:read']);
  const [expiry, setExpiry] = useState<Expiry>(me.defaultExpiryDays);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const sudo = useSudo();
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const submit = async () => {
    setBusy(true); setProblem('');
    const r = await sudo.run((password) => createKey({ name: name.trim(), kind, scopes: picked, expiresInDays: expiry }, password));
    setBusy(false);
    if (!r) return;
    if (r.ok) onMade(r.value.secret); else setProblem(r.message);
  };
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="block space-y-1.5">
        <span className="text-[14px] font-medium">Name</span>
        <input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Zapier, my publishing script…" required autoFocus />
      </label>
      {me.canWorkspaceKeys && (
        <div className="space-y-1.5">
          <span className="text-[14px] font-medium">For</span>
          <div role="radiogroup" aria-label="Who the key is for" className={`${SEGMENTED} w-fit`}>
            {(['personal', 'workspace'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={SEGMENT}>{k === 'personal' ? 'Just me' : 'The workspace'}</button>
            ))}
          </div>
          <p className="text-[13px] text-[#4A4E55]">{kind === 'personal' ? 'Only you and the workspace admins see it.' : 'For an integration the team shares; every admin can manage it.'} Either way it acts as you and stops if you leave.</p>
        </div>
      )}
      <Permissions me={me} picked={picked} toggle={toggle} />
      <label className="block space-y-1.5">
        <span className="text-[14px] font-medium">Expires</span>
        <select className={`${INPUT} w-auto`} value={String(expiry)} onChange={(e) => setExpiry(e.target.value === 'never' ? 'never' : Number(e.target.value))}>
          {[...me.expiryDays, 'never' as const].map((d) => <option key={String(d)} value={String(d)}>{EXPIRY_LABEL(d)}</option>)}
        </select>
      </label>
      <ConfirmIdentity sudo={sudo} />
      {problem && <p role="alert" className="text-[14px] text-[#FF3B1F]">{problem}</p>}
      <div className="flex justify-end">
        <button type="submit" className={BTN_PRIMARY} disabled={busy || !name.trim() || !picked.length || sudo.need === 'recent-sign-in' || (sudo.need !== null && !sudo.password)}>{busy ? 'Making…' : sudo.need ? 'Confirm and make key' : 'Make key'}</button>
      </div>
    </form>
  );
}

export function NewKeyDialog({ open, me, onClose }: { open: boolean; me: KeyList; onClose: (made: boolean) => void }) {
  const [secret, setSecret] = useState<string | null>(null);
  const close = () => { const made = Boolean(secret); setSecret(null); onClose(made); };
  return (
    <Modal open={open} onClose={close} title={secret ? 'Your new API key' : 'New API key'} description={secret ? undefined : `For the ${me.workspace.name} workspace.`} maxWidth="max-w-xl"
      footer={secret ? <button type="button" className={BTN_SECONDARY} onClick={close}>Done</button> : undefined}>
      {secret
        ? <SecretOnce label="API key" value={secret} note="Copy it now and keep it somewhere safe. Cue stores only a fingerprint of it, so it cannot be shown again." />
        : <Form me={me} onMade={setSecret} />}
    </Modal>
  );
}
