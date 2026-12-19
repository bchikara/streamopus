'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { BTN_DANGER_SM, BTN_PRIMARY_SM, BTN_SECONDARY, CHIP } from '../../ui';
import { Group, Row, Switch } from '../parts';
import { disable, forgetDevices, getTwoStep, newRecoveryCodes, setAlwaysAsk, type TwoStepStatus } from '@/lib/auth/twoStepApi';
import { ConfirmIdentity, useSudo } from '../developer/ConfirmIdentity';
import { CodeInput, RecoveryCodes, TwoStepSetup } from './TwoStepSetup';
import { LinesSkeleton } from '../../states/Skeleton';

/**
 * Settings > Sign-in & security, two-step sign-in. GitHub's and Google's
 * pattern: one row saying on or off, the setup unfolding under it, and once
 * on, the parts a person manages (recovery codes left, remembered devices,
 * "always ask" after Google/GitHub). Every change that weakens it (turning it
 * off, new codes) asks for a code from the app first, in place.
 */

const SECURITY = '/dashboard/settings?s=security';
type Mode = 'idle' | 'setup' | 'codes' | 'off' | 'renew' | 'ask-off';
type Action = 'off' | 'renew' | 'ask-off';
const ACTION_LABEL: Record<Action, string> = { off: 'Turn off', renew: 'Make new codes', 'ask-off': 'Stop asking' };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '');

/** Turn off or make new codes: a code (or recovery code) from the person, then the action. */
function CodeConfirm({ action, onDone, onCancel }: { action: Action; onDone: (s: TwoStepStatus, codes?: string[]) => void; onCancel: () => void }) {
  const sudo = useSudo();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const submit = async (e?: { preventDefault: () => void }) => {
    e?.preventDefault();
    setBusy(true); setProblem('');
    const clean = code.trim();
    const r = action === 'off' ? await sudo.run((pw) => disable(clean, pw))
      : action === 'renew' ? await sudo.run((pw) => newRecoveryCodes(clean, pw))
        : await setAlwaysAsk(false, clean);
    setBusy(false);
    if (!r) return;
    if (!r.ok) { setProblem(r.message); return; }
    if ('recoveryCodes' in r.value) onDone(r.value.twoStep, r.value.recoveryCodes);
    else onDone(r.value as TwoStepStatus);
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-[16px] bg-[#F6F7F8] p-4" data-testid={`two-step-${action}`}>
      <CodeInput id={`two-step-${action}-code`} value={code} onChange={setCode} allowRecovery label="Enter a code from your app (or a recovery code)" />
      <ConfirmIdentity sudo={sudo} back={SECURITY} what="To change two-step sign-in" />
      {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} className={BTN_SECONDARY}>Keep it</button>
        <button type="submit" disabled={busy || code.trim().length < 6} className={action === 'off' ? BTN_DANGER_SM : BTN_PRIMARY_SM}>
          {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}{ACTION_LABEL[action]}
        </button>
      </div>
    </form>
  );
}

function OnRows({ s, mode, setMode, apply }: { s: TwoStepStatus; mode: Mode; setMode: (m: Mode) => void; apply: (s: TwoStepStatus, codes?: string[]) => void }) {
  const [problem, setProblem] = useState('');
  // Turning it on adds protection and saves at once; turning it off asks for a code first.
  const toggle = async (v: boolean) => {
    if (!v) { setMode('ask-off'); return; }
    const r = await setAlwaysAsk(true); if (r.ok) apply(r.value); else setProblem(r.message);
  };
  const forget = async () => { const r = await forgetDevices(); if (r.ok) apply(r.value); else setProblem(r.message); };
  const required = s.requiredBy.length > 0;
  return (
    <>
      <Row title="Authenticator app" hint={`On since ${when(s.enabledAt)}. Signing in with your password or an email link asks for a code.${required ? ` Required by ${s.requiredBy.map((w) => w.name).join(', ')}.` : ''}`}>
        {mode === 'off' ? null : required ? <span className={CHIP}>Required</span> : <button type="button" onClick={() => setMode('off')} className={BTN_SECONDARY}>Turn off</button>}
      </Row>
      {mode === 'off' && <div className="px-5 pb-4"><CodeConfirm action="off" onCancel={() => setMode('idle')} onDone={(n) => { apply(n); setMode('idle'); }} /></div>}
      <Row title="Recovery codes" hint={`${s.recoveryLeft} of 10 left. Each signs you in once if you lose your phone.`}>
        {mode !== 'renew' && <button type="button" onClick={() => setMode('renew')} className={BTN_SECONDARY}>Make new codes</button>}
      </Row>
      {mode === 'renew' && <div className="px-5 pb-4"><CodeConfirm action="renew" onCancel={() => setMode('idle')} onDone={(n, codes) => apply(n, codes)} /></div>}
      <Row title="Ask after Google or GitHub sign-in" hint="Google and GitHub already check it is you, so Cue does not ask again unless this is on.">
        <Switch label="Ask after Google or GitHub sign-in" on={s.alwaysAsk} onChange={(v) => void toggle(v)} />
      </Row>
      {mode === 'ask-off' && <div className="px-5 pb-4"><CodeConfirm action="ask-off" onCancel={() => setMode('idle')} onDone={(n) => { apply(n); setMode('idle'); }} /></div>}
      <Row title="Remembered devices" hint={`${s.rememberedDevices === 1 ? '1 browser skips' : `${s.rememberedDevices} browsers skip`} the code for 30 days after you ticked "Remember this device".`}>
        <button type="button" onClick={() => void forget()} disabled={!s.rememberedDevices} className={BTN_SECONDARY}>Forget all</button>
      </Row>
      {problem && <p role="alert" className="px-5 pb-3 text-[14px] text-[#C42A14]">{problem}</p>}
    </>
  );
}

export function TwoStepSection() {
  const [s, setS] = useState<TwoStepStatus | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<Mode>('idle');
  const [codes, setCodes] = useState<string[] | null>(null);
  const load = useCallback(async () => { const r = await getTwoStep(); if (r.ok) setS(r.value); else setError(r.message); }, []);
  useEffect(() => { void load(); }, [load]);
  const apply = (next: TwoStepStatus, fresh?: string[]) => { setS(next); if (fresh) { setCodes(fresh); setMode('codes'); } };

  if (!s) return error ? <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p> : <LinesSkeleton label="Loading two-step sign-in" lines={2} />;
  return (
    <Group title="Two-step sign-in">
      {s.requiredBy.length > 0 && !s.enabled && (
        <p role="status" className="flex items-start gap-2 px-5 py-3 text-[14px]" data-testid="two-step-required">
          <ShieldCheck size={16} aria-hidden className="mt-0.5 shrink-0" />{s.requiredBy.map((w) => w.name).join(', ')} {s.requiredBy.length === 1 ? 'requires' : 'require'} two-step sign-in. Set it up to open {s.requiredBy.length === 1 ? 'its' : 'their'} work.
        </p>
      )}
      {mode === 'codes' && codes ? (
        <div className="px-5 py-4"><RecoveryCodes codes={codes} onDone={() => { setCodes(null); setMode('idle'); }} /></div>
      ) : s.enabled ? (
        <OnRows s={s} mode={mode} setMode={setMode} apply={apply} />
      ) : (
        <>
          <Row title="Authenticator app" hint="Off. Add a code from an app on your phone to every sign-in with your password or an email link.">
            {mode !== 'setup' && <button type="button" onClick={() => setMode('setup')} className={BTN_PRIMARY_SM} data-testid="two-step-set-up">Set up</button>}
          </Row>
          {mode === 'setup' && <div className="px-5 pb-4"><TwoStepSetup onCancel={() => setMode('idle')} onEnabled={(e) => apply(e.twoStep, e.recoveryCodes)} /></div>}
        </>
      )}
    </Group>
  );
}
