'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import { BTN_SECONDARY, DIALOG, FOCUS, TAP } from '../ui';
import { tapeFontVars } from '../fonts';
import { GROUP_LABEL, guideById, guidePath } from '@/lib/help/connectGuides';
import { GuideBody, StatusLine } from './GuideBody';

/**
 * How to connect side panel. Pattern from Stripe Dashboard's contextual help
 * and Notion's help sidebar: the guide opens beside the screen without a
 * backdrop, so you can read the steps and paste the key into the form at the
 * same time (a modal would hide the very field you are filling in). Esc or
 * the close button returns focus to the link that opened it. Every guide has
 * its own page (/help/connect/<id>) for support to link to: Copy link and
 * Open as a page sit at the foot, Linear-help style. It sits above dialogs
 * (--z-toast) because it opens from inside them, e.g. the Go live panel.
 */

interface Props {
  guide: string | null;
  onClose: () => void;
}

function CopyLink({ id }: { id: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${guidePath(id)}`);
      setState('copied');
    } catch {
      setState('failed');
    }
  };
  return (
    <button type="button" onClick={() => { void copy(); }} className={`${BTN_SECONDARY} !px-3.5 !py-1.5 !text-[13px]`}>
      {state === 'copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      <span role="status">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy link'}</span>
    </button>
  );
}

export function ConnectGuidePanel({ guide: openId, onClose }: Props) {
  const [id, setId] = useState(openId);
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => { setId(openId); }, [openId]);
  useEffect(() => {
    if (!openId) return;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    // Capture phase on window, before a dialog underneath (cue/Modal listens on
    // document): Esc closes this panel only, and Tab inside the panel is not
    // pulled back into that dialog's focus trap.
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current(); return; }
      if (e.key === 'Tab' && panelRef.current?.contains(document.activeElement)) e.stopPropagation();
    };
    window.addEventListener('keydown', keys, true);
    return () => { window.removeEventListener('keydown', keys, true); back?.focus(); };
  }, [openId]);
  const show = (next: string) => { setId(next); scrollRef.current?.scrollTo({ top: 0 }); };
  const guide = id ? guideById(id) : undefined;

  return (
    <AnimatePresence>
      {openId && guide && (
        <motion.aside
          ref={panelRef} role="dialog" aria-modal="false" aria-labelledby="connect-guide-title" data-testid="connect-guide-panel" data-guide={guide.id}
          initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }} transition={{ duration: 0.16 }}
          style={{ zIndex: 'var(--z-toast)' }}
          className={`${tapeFontVars} ${DIALOG} font-tape text-black antialiased fixed bottom-4 right-4 top-4 flex w-[min(440px,calc(100vw-32px))] flex-col max-sm:bottom-2 max-sm:left-2 max-sm:right-2 max-sm:top-auto max-sm:max-h-[85dvh] max-sm:w-auto`}
        >
          <div className="flex items-start justify-between gap-3 px-6 pb-1 pt-5">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#4A4E55]">How to connect · {GROUP_LABEL[guide.group]}</p>
              <h2 id="connect-guide-title" className="mt-0.5 font-tape-display text-[24px] font-medium leading-tight">{guide.title}</h2>
              <p className="mt-1 text-[14px] text-[#4A4E55]">{guide.summary}</p>
              <StatusLine guide={guide} />
            </div>
            <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${TAP} ${FOCUS}`}><X size={18} aria-hidden /></button>
          </div>
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-6 pb-2">
            <GuideBody guide={guide} onOpen={show} />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-[#E3E5E8] px-6 py-3.5">
            <CopyLink id={guide.id} />
            <a href={guidePath(guide.id)} target="_blank" rel="noreferrer" className={`${BTN_SECONDARY} !px-3.5 !py-1.5 !text-[13px]`}><ExternalLink size={14} aria-hidden /> Open as a page</a>
            <a href="/contact" target="_blank" rel="noreferrer" className={`ml-auto text-[13px] font-medium text-black underline underline-offset-2 ${FOCUS}`}>Still stuck? Contact us</a>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
