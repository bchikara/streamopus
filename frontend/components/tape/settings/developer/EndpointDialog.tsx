'use client';

import { useState } from 'react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT } from '../../ui';
import { addEndpoint } from '@/lib/developer/api';
import { EVENT_LABEL } from '@/lib/developer/view';
import { SecretOnce } from './SecretOnce';
import { ConfirmIdentity, useSudo } from './ConfirmIdentity';

/**
 * Add a webhook endpoint (Stripe's "Add endpoint": the address, which events,
 * then the signing secret once). The address must be https on a public
 * host; Cue checks it now and again before every delivery. The signing
 * secret is made here, so adding needs sudo mode (ConfirmIdentity).
 */

function Form({ events, onMade }: { events: string[]; onMade: (secret: string) => void }) {
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [picked, setPicked] = useState<string[]>(events);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const sudo = useSudo();
  const toggle = (e: string) => setPicked((p) => (p.includes(e) ? p.filter((x) => x !== e) : [...p, e]));
  const submit = async () => {
    setBusy(true); setProblem('');
    const r = await sudo.run((password) => addEndpoint({ url: url.trim(), events: picked, description }, password));
    setBusy(false);
    if (!r) return;
    if (r.ok) onMade(r.value.secret); else setProblem(r.message);
  };
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="block space-y-1.5">
        <span className="text-[14px] font-medium">Endpoint address</span>
        <input className={INPUT} type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/cue-webhooks" required autoFocus />
      </label>
      <label className="block space-y-1.5">
        <span className="text-[14px] font-medium">Description <span className="font-normal text-[#6B6F76]">(optional)</span></span>
        <input className={INPUT} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={120} placeholder="Zapier: new clips to Slack" />
      </label>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-[14px] font-medium">Events to send</legend>
        {events.map((e) => (
          <label key={e} className="flex items-center gap-2 rounded-[10px] px-2 py-1.5 text-[14px] hover:bg-[#F6F7F8]">
            <input type="checkbox" checked={picked.includes(e)} onChange={() => toggle(e)} className="h-4 w-4 accent-black" />
            <span>{EVENT_LABEL[e] ?? e}</span>
            <code className="ml-auto font-mono text-[12px] text-[#6B6F76]">{e}</code>
          </label>
        ))}
      </fieldset>
      <ConfirmIdentity sudo={sudo} />
      {problem && <p role="alert" className="text-[14px] text-[#FF3B1F]">{problem}</p>}
      <div className="flex justify-end">
        <button type="submit" className={BTN_PRIMARY} disabled={busy || !url.trim() || !picked.length || sudo.need === 'recent-sign-in' || (sudo.need !== null && !sudo.password)}>{busy ? 'Checking…' : sudo.need ? 'Confirm and add' : 'Add endpoint'}</button>
      </div>
    </form>
  );
}

export function EndpointDialog({ open, events, onClose }: { open: boolean; events: string[]; onClose: (made: boolean) => void }) {
  const [secret, setSecret] = useState<string | null>(null);
  const close = () => { const made = Boolean(secret); setSecret(null); onClose(made); };
  return (
    <Modal open={open} onClose={close} title={secret ? 'Endpoint added' : 'Add webhook endpoint'} maxWidth="max-w-xl"
      description={secret ? undefined : 'Cue sends a signed POST to this address when something happens in this workspace.'}
      footer={secret ? <button type="button" className={BTN_SECONDARY} onClick={close}>Done</button> : undefined}>
      {secret
        ? <SecretOnce label="Signing secret" value={secret} note="Use it to check the Cue-Signature header on every event. It is shown once; make a new one from the endpoint if you lose it." />
        : <Form events={events} onMade={setSecret} />}
    </Modal>
  );
}
