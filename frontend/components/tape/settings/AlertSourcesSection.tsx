'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, Copy, Loader2 } from 'lucide-react';
import { BTN_DANGER_SM, BTN_PRIMARY_SM, BTN_SECONDARY, INPUT } from '../ui';
import { Group, Switch } from './parts';
import { LinesSkeleton } from '../states/Skeleton';
import { HowToConnect } from '../help/HowToConnect';
import { SOURCE_LABEL, TOKEN_HELP, sourceLine, takesToken, type SourcePlatform, type SourceView } from '@/lib/alerts/sourceStatus';
import {
  connectTwitch, disconnectSource, linkYouTubeChannel, loadSources, saveSourceToken, setSourceEnabled, type SourcesResult,
} from '@/lib/alerts/sourcesApi';

/**
 * Settings > Alert sources. References: Streamlabs' and StreamElements'
 * integrations lists (one row per platform with its state), Linear's and
 * Zapier's integration settings (a key is pasted inline in its own row, never
 * in a modal), Vercel's webhook screens (a read-only address with Copy that
 * says "Copied"), Discord's connections (a lost connection says "Reconnect"
 * on its own row, never a page banner). Pattern kept: five rows in one white
 * card, each with one calm line on what it is doing; red only when the host
 * must fix something; disconnect asked once, inline.
 */

const MARK: Record<SourcePlatform, string> = { twitch: 'TW', youtube: 'YT', streamlabs: 'SL', streamelements: 'SE', kofi: 'KF' };
const TONE = { calm: 'text-[#4A4E55]', good: 'text-black', fix: 'text-[#C42A14]' } as const;

function ReturnNote() {
  const params = useSearchParams();
  if (params.get('connected') === 'twitch') return <p role="status" className="mb-5 rounded-[14px] bg-[#F6F7F8] px-4 py-3 text-[15px]">Connected {params.get('name') || 'Twitch'} on Twitch.</p>;
  if (params.get('platform') === 'twitch' && params.get('error')) return <p role="alert" className="mb-5 rounded-[14px] bg-[#F6F7F8] px-4 py-3 text-[15px]">{params.get('error')}</p>;
  return null;
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return (
    <div className="flex items-center gap-2">
      <input readOnly value={value} aria-label="Ko-fi webhook address" onFocus={(e) => e.currentTarget.select()} className={`${INPUT} font-mono text-[13px]`} />
      <button type="button" onClick={() => { void copy(); }} className={BTN_SECONDARY}>
        {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}<span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
      </button>
    </div>
  );
}

function TokenForm({ platform, onDone, onCancel }: { platform: SourcePlatform; onDone: (r: SourcesResult) => void; onCancel: () => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const help = TOKEN_HELP[platform];
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await saveSourceToken(platform, value);
    setBusy(false);
    onDone(r);
  };
  return (
    <form onSubmit={(e) => { void save(e); }} className="space-y-2">
      <label className="block text-[14px] font-medium" htmlFor={`token-${platform}`}>{help?.field ?? 'Token'}</label>
      <input id={`token-${platform}`} type="password" autoComplete="off" spellCheck={false} autoFocus value={value} onChange={(e) => setValue(e.target.value)} className={INPUT} />
      {help && <p className="text-[13px] leading-snug text-[#4A4E55]">Find it in {help.where}. Cue keeps it encrypted and never shows it again.</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={BTN_SECONDARY}>Cancel</button>
        <button type="submit" disabled={busy || !value.trim()} className={BTN_PRIMARY_SM}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Save</button>
      </div>
    </form>
  );
}

function ConnectButton({ s, onResult, onPaste }: { s: SourceView; onResult: (r: SourcesResult) => void; onPaste: () => void }) {
  const [busy, setBusy] = useState(false);
  const word = s.status === 'reconnect' ? 'Reconnect' : 'Connect';
  const go = async () => {
    if (takesToken(s.platform)) { onPaste(); return; }
    setBusy(true);
    if (s.platform === 'twitch') {
      const r = await connectTwitch();
      if (r.ok) { window.location.assign(r.url); return; }
      setBusy(false);
      onResult({ ok: false, message: r.message });
      return;
    }
    const r = await linkYouTubeChannel();
    setBusy(false);
    onResult(r);
  };
  return (
    <button type="button" onClick={() => { void go(); }} disabled={busy} className={BTN_SECONDARY}>
      {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}{s.platform === 'youtube' && s.status !== 'reconnect' ? 'Use my channel' : word}
    </button>
  );
}

function RowActions({ s, onResult, onPaste }: { s: SourceView; onResult: (r: SourcesResult) => void; onPaste: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (call: () => Promise<SourcesResult>) => { setBusy(true); const r = await call(); setBusy(false); setAsking(false); onResult(r); };
  if (!s.setUp) return null;
  if (!s.connected) return <ConnectButton s={s} onResult={onResult} onPaste={onPaste} />;
  if (asking) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-[14px]">Disconnect {s.label}?</span>
        <button type="button" disabled={busy} onClick={() => { void run(() => disconnectSource(s.platform)); }} className={BTN_DANGER_SM}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Disconnect</button>
        <button type="button" autoFocus onClick={() => setAsking(false)} className={BTN_SECONDARY}>Keep</button>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      {s.status === 'reconnect' && <ConnectButton s={s} onResult={onResult} onPaste={onPaste} />}
      <Switch label={`Alerts from ${s.label}`} on={s.enabled} onChange={(on) => { void run(() => setSourceEnabled(s.platform, on)); }} />
      <button type="button" onClick={() => setAsking(true)} className={BTN_SECONDARY}>Disconnect</button>
    </span>
  );
}

function SourceRow({ s, onResult }: { s: SourceView; onResult: (r: SourcesResult) => void }) {
  const [pasting, setPasting] = useState(false);
  const line = sourceLine(s);
  return (
    <li data-testid={`alert-source-${s.platform}`} className="space-y-3 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <span className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#F6F7F8] text-[12px] font-semibold">{MARK[s.platform]}</span>
          <span className="min-w-0">
            <span className="block font-medium">{SOURCE_LABEL[s.platform]}{s.name && s.name !== s.label ? <span className="ml-1.5 font-normal text-[#6B6F76]">{s.name}</span> : null}</span>
            <span role={line.tone === 'fix' ? 'alert' : undefined} className={`block text-[14px] leading-snug ${TONE[line.tone]}`}>{line.text}</span>
          </span>
        </span>
        {!pasting && <RowActions s={s} onResult={onResult} onPaste={() => setPasting(true)} />}
      </div>
      {pasting && <TokenForm platform={s.platform} onCancel={() => setPasting(false)} onDone={(r) => { if (r.ok) setPasting(false); onResult(r); }} />}
      {s.platform === 'kofi' && s.connected && s.webhookUrl && (
        <div className="space-y-1.5">
          <p className="text-[13px] text-[#4A4E55]">Paste this address into Ko-fi &gt; Settings &gt; API &gt; Webhooks, then Update.</p>
          <CopyField value={s.webhookUrl} />
        </div>
      )}
    </li>
  );
}

const HINT: Partial<Record<SourcePlatform, string>> = {
  twitch: 'Follows, subs, gifted subs, cheers and raids.',
  youtube: 'Super Chats, Super Stickers and new members, from the live chat of your connected channel.',
  streamlabs: 'Tips, and the Twitch and YouTube events Streamlabs already sees.',
  streamelements: 'Tips, follows, subs, cheers and raids from StreamElements.',
  kofi: 'Ko-fi tips, memberships and shop orders.',
};

export function AlertSourcesSection() {
  const [sources, setSources] = useState<SourceView[] | null>(null);
  const [problem, setProblem] = useState('');
  const apply = useCallback((r: SourcesResult) => {
    if (r.ok) { setSources(r.sources); setProblem(''); } else setProblem(r.message);
  }, []);
  const reload = useCallback(async () => apply(await loadSources()), [apply]);
  useEffect(() => { void reload(); }, [reload]);
  const live = Boolean(sources?.some((s) => s.live));
  useEffect(() => {
    // While a stream is live, the states move on their own: read them again now and then, and when the tab comes back.
    const onFocus = () => { void reload(); };
    window.addEventListener('focus', onFocus);
    const timer = live ? window.setInterval(onFocus, 15_000) : undefined;
    return () => { window.removeEventListener('focus', onFocus); if (timer) window.clearInterval(timer); };
  }, [live, reload]);
  if (!sources && !problem) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading alert sources" lines={5} /></div>;
  return (
    <div className="space-y-6">
      <ReturnNote />
      {problem && <p role="alert" className="text-[15px] text-[#C42A14]">{problem}</p>}
      {sources && (
        <Group>
          <ul className="divide-y divide-[#E3E5E8]">
            {sources.map((s) => <SourceRow key={s.platform} s={{ ...s, label: SOURCE_LABEL[s.platform] }} onResult={apply} />)}
          </ul>
        </Group>
      )}
      <div className="space-y-1 text-[14px] text-[#4A4E55]">
        {(Object.keys(HINT) as SourcePlatform[]).map((p) => <p key={p}><span className="font-medium text-black">{SOURCE_LABEL[p]}:</span> {HINT[p]}</p>)}
        <p className="pt-2">Sources listen only while you are live, and show on stream through the Alerts source in your scene. The same event from two sources shows once.</p>
        <HowToConnect guide="alerts-direct" className="mt-1" />
      </div>
    </div>
  );
}
