'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Link2, RefreshCw } from 'lucide-react';
import { BTN_PRIMARY, BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, SEGMENT, SEGMENTED } from '../ui';
import { getOverlayLink, makeOverlayLink, maskedUrl, overlayUrl, turnOffOverlayLink, type OverlayLink, type OverlayResult } from './overlayApi';

/**
 * Overlay link: a setup's graphics as an OBS / Streamlabs Desktop Browser
 * Source. Patterns borrowed: Streamlabs widget URLs (the secret stays hidden
 * until you ask, Copy is one press, "generate a new URL" kills the old one),
 * Stripe's key roll (an inline confirm that says what breaks, no modal),
 * OBS's Browser Source dialog (tell the exact width and height to type).
 * Hidden by default because streamers show this page on stream by accident.
 * States: loading, off, on, copied, working, failed (one calm line).
 */

type Phase = 'loading' | 'ready' | 'hidden';

function useOverlayLink(setupId: string, hideIfNotOwner: boolean) {
  const [link, setLink] = useState<OverlayLink | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const apply = useCallback((r: OverlayResult) => {
    if ('link' in r) { setLink(r.link); setError(null); setPhase('ready'); return true; }
    // A producer opening the Show panel is not the setup's owner: no panel, no message.
    if (hideIfNotOwner && (r.status === 404 || r.status === 403 || r.status === 401)) setPhase('hidden');
    else { setError(r.error); setPhase('ready'); }
    return false;
  }, [hideIfNotOwner]);
  useEffect(() => { setPhase('loading'); void getOverlayLink(setupId).then(apply); }, [setupId, apply]);
  const run = async (call: (id: string) => Promise<OverlayResult>) => { setBusy(true); const ok = apply(await call(setupId)); setBusy(false); return ok; };
  return { link, phase, busy, error, make: () => run(makeOverlayLink), off: () => run(turnOffOverlayLink), retry: () => run(getOverlayLink) };
}

function CopyField({ url }: { url: string }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setCopied(false), 2000); } catch { setShown(true); }
  };
  return (
    <div className="flex items-center gap-2">
      <code data-testid="overlay-url" data-url={url} className="min-w-0 flex-1 truncate rounded-[12px] border-[1.5px] border-black bg-white px-3 py-2.5 text-[13px] text-black">{shown ? url : maskedUrl(url)}</code>
      <button type="button" onClick={() => setShown((s) => !s)} aria-label={shown ? 'Hide link' : 'Show link'} title={shown ? 'Hide link' : 'Show link'} className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`}>{shown ? <EyeOff size={16} /> : <Eye size={16} />}</button>
      <button type="button" onClick={() => void copy()} className={BTN_PRIMARY_SM} aria-live="polite">{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copied' : 'Copy link'}</button>
    </div>
  );
}

function LinkOn({ path, busy, make, off, compact }: { path: string; busy: boolean; make: () => Promise<boolean>; off: () => Promise<boolean>; compact: boolean }) {
  const [format, setFormat] = useState<'landscape' | 'portrait'>('landscape');
  const [confirm, setConfirm] = useState(false);
  const size = format === 'portrait' ? 'width 1080, height 1920' : 'width 1920, height 1080';
  return (
    <div className="space-y-3">
      {!compact && (
        <div role="radiogroup" aria-label="Canvas" className={`w-fit ${SEGMENTED}`}>
          {(['landscape', 'portrait'] as const).map((f) => <button key={f} type="button" role="radio" aria-checked={format === f} onClick={() => setFormat(f)} className={SEGMENT}>{f === 'landscape' ? '16:9' : '9:16'}</button>)}
        </div>
      )}
      <CopyField url={overlayUrl(path, format)} />
      <p className="text-[13px] leading-relaxed text-[#4A4E55]">Add as Browser Source in OBS: <b className="font-medium text-black">{size}</b>. In Streamlabs Desktop it is the same source. Keep the link private: anyone with it can see your graphics.</p>
      {confirm ? (
        <div role="alertdialog" aria-label="Make a new link?" className="flex flex-wrap items-center gap-2 rounded-[16px] border-2 border-black bg-white p-3">
          <p className="text-[14px]">The old link stops working. Paste the new one into OBS.</p>
          <button type="button" disabled={busy} onClick={() => void make().then(() => setConfirm(false))} className={`ml-auto ${BTN_SECONDARY}`}>Make new link</button>
          <button type="button" onClick={() => setConfirm(false)} className={BTN_SECONDARY}>Keep this one</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => setConfirm(true)} className={BTN_SECONDARY}><RefreshCw size={15} /> Regenerate</button>
          <button type="button" disabled={busy} onClick={() => void off()} className={BTN_SECONDARY}>Turn off</button>
        </div>
      )}
    </div>
  );
}

export function OverlayLinkPanel({ setupId, compact = false, hideIfNotOwner = false }: { setupId: string; compact?: boolean; hideIfNotOwner?: boolean }) {
  const { link, phase, busy, error, make, off, retry } = useOverlayLink(setupId, hideIfNotOwner);
  if (phase === 'hidden') return null;
  return (
    <section aria-label="Overlay link" data-testid="overlay-link-panel" className={compact ? 'space-y-3 rounded-[20px] border-2 border-black bg-white p-4' : 'max-w-[720px] space-y-4'}>
      <div>
        <h2 className={compact ? 'font-tape-display text-[17px] font-medium' : 'text-[17px] font-medium'}>Overlay link</h2>
        <p className="mt-1 text-[14px] text-[#4A4E55]">Your graphics (text, lower thirds, ticker, countdown, clock, goal, pictures) on a see-through page for OBS or Streamlabs Desktop. No cameras, no sound. It follows the Show panel and scene changes live.</p>
      </div>
      {phase === 'loading' && <div aria-label="Loading the overlay link" className="h-11 animate-pulse rounded-[12px] bg-[#F6F7F8]" />}
      {phase === 'ready' && link?.on && <LinkOn path={link.path} busy={busy} make={make} off={off} compact={compact} />}
      {phase === 'ready' && link && !link.on && (
        <button type="button" disabled={busy} onClick={() => void make()} className={compact ? BTN_PRIMARY_SM : BTN_PRIMARY}><Link2 size={16} /> Get overlay link</button>
      )}
      {error && <p role="status" className="text-[14px] text-[#4A4E55]">{error}{!link && <button type="button" disabled={busy} onClick={() => void retry()} className={`ml-2 font-medium text-black underline ${FOCUS}`}>Try again</button>}</p>}
    </section>
  );
}
