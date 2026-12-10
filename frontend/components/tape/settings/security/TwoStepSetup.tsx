'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Loader2 } from 'lucide-react';
import { QrCode } from '../../library/QrCode';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT } from '../../ui';
import { enable, startSetup, type Enabled } from '@/lib/auth/twoStepApi';
import { rememberToken } from '@/lib/auth/rememberToken';
import { ConfirmIdentity, useSudo } from '../developer/ConfirmIdentity';

/**
 * Setting up two-step sign-in, in place (GitHub's and Google's order): scan
 * the QR code (or type the key), confirm one code from the app, then save the
 * 10 recovery codes before finishing. Never a modal: it unfolds under the row
 * and can be cancelled until the code is confirmed. The recovery step cannot
 * be skipped by accident: "Done" waits for "I saved these codes".
 */

const SECURITY = '/dashboard/settings?s=security';
const groups = (key: string) => key.match(/.{1,4}/g)?.join(' ') ?? key;

/** A 6-digit code box: numeric keyboard on phones, one-time-code autofill. */
export function CodeInput({ value, onChange, id, label = 'Code from your authenticator app', allowRecovery = false }: { value: string; onChange: (v: string) => void; id: string; label?: string; allowRecovery?: boolean }) {
  return (
    <label htmlFor={id} className="block space-y-1.5">
      <span className="text-[14px] font-medium">{label}</span>
      <input
        id={id} value={value} onChange={(e) => onChange(e.target.value.slice(0, allowRecovery ? 12 : 7))}
        inputMode={allowRecovery ? 'text' : 'numeric'} autoComplete="one-time-code" spellCheck={false} placeholder={allowRecovery ? '123456 or xxxxx-xxxxx' : '123456'}
        className={`${INPUT} max-w-[240px] font-mono tracking-[0.2em]`} data-testid="two-step-code"
      />
    </label>
  );
}

export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = `Cue recovery codes\nEach code works once. Keep them somewhere safe.\n\n${codes.join('\n')}\n`;
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); } };
  const href = `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`;
  return (
    <div className="space-y-3 rounded-[16px] bg-[#F6F7F8] p-4" data-testid="recovery-codes">
      <p className="text-[15px] font-medium">Save your recovery codes</p>
      <p className="text-[14px] text-[#4A4E55]">If you lose your phone, each of these lets you sign in once. This is the only time Cue shows them.</p>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-[12px] border-[1.5px] border-black bg-white p-3 font-mono text-[15px] sm:max-w-[360px]">
        {codes.map((c) => <li key={c} data-testid="recovery-code">{c}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void copy()} className={BTN_SECONDARY}>{copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}{copied ? 'Copied' : 'Copy'}</button>
        <a href={href} download="cue-recovery-codes.txt" className={BTN_SECONDARY}><Download size={15} aria-hidden />Download</a>
      </div>
      <label className="flex items-center gap-2 text-[14px]">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className={`h-4 w-4 accent-[#C7F000] ${FOCUS}`} />
        I saved these codes somewhere safe
      </label>
      <button type="button" disabled={!saved} onClick={onDone} className={BTN_PRIMARY_SM}>Done</button>
    </div>
  );
}

interface SetupProps { onCancel: () => void; onEnabled: (e: Enabled) => void }

/** Step 1 (scan) and step 2 (confirm a code). */
export function TwoStepSetup({ onCancel, onEnabled }: SetupProps) {
  const sudo = useSudo();
  const [secret, setSecret] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const begin = async () => {
    setBusy(true); setProblem('');
    const r = await sudo.run((password) => startSetup(password));
    setBusy(false);
    if (r && r.ok) setSecret(r.value);
    else if (r) setProblem(r.message);
  };
  // Opening the setup starts it; the password is asked only if the server wants it (sudo).
  const started = useRef(false);
  useEffect(() => { if (started.current) return; started.current = true; void begin(); });
  const confirm = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    setBusy(true); setProblem('');
    const r = await enable(code.replace(/\s/g, ''));
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return; }
    if (r.value.accessToken) rememberToken(r.value.accessToken);
    onEnabled(r.value);
  };

  if (!secret) {
    return (
      <div className="space-y-3" data-testid="two-step-start">
        <ConfirmIdentity sudo={sudo} onConfirm={() => void begin()} busy={busy} back={SECURITY} what="To change two-step sign-in" />
        {busy && !sudo.need && <p role="status" className="flex items-center gap-2 text-[14px] text-[#4A4E55]"><Loader2 size={15} className="animate-spin" aria-hidden />Making your key</p>}
        {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
        <button type="button" onClick={onCancel} className={BTN_SECONDARY}>Cancel</button>
      </div>
    );
  }
  return (
    <form onSubmit={(e) => void confirm(e)} className="space-y-4 rounded-[16px] bg-[#F6F7F8] p-4" data-testid="two-step-setup">
      <div className="flex flex-wrap items-start gap-5">
        <QrCode text={secret.uri} size={168} label="QR code for your authenticator app" />
        <div className="min-w-0 max-w-[340px] space-y-2 text-[14px]">
          <p className="text-[15px] font-medium">1. Scan this with your authenticator app</p>
          <p className="text-[#4A4E55]">Google Authenticator, 1Password, Authy or Microsoft Authenticator all work.</p>
          <p className="text-[#4A4E55]">Can&apos;t scan? Enter this key instead:</p>
          <code className="block break-all rounded-[10px] bg-white px-2.5 py-1.5 font-mono text-[14px] text-black" data-testid="two-step-secret" data-secret={secret.secret}>{groups(secret.secret)}</code>
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-[15px] font-medium">2. Enter the 6-digit code it shows</p>
        <CodeInput id="two-step-setup-code" value={code} onChange={setCode} />
      </div>
      {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={BTN_SECONDARY}>Cancel</button>
        <button type="submit" disabled={busy || code.replace(/\s/g, '').length !== 6} className={BTN_PRIMARY_SM}>{busy && <Loader2 size={15} className="animate-spin" aria-hidden />}Turn on</button>
      </div>
    </form>
  );
}
