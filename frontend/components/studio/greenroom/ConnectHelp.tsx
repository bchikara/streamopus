'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { BTN_SECONDARY, DIALOG, FOCUS, TAP, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import type { AudioClockState } from '@/lib/media/audioClock';
import { guidePath } from '@/lib/help/connectGuideTypes';
import { BROWSER_LABEL, BROWSER_STEPS, detectBrowser, type BrowserName } from './PermissionHelp';
import { openSupportChat } from '@/components/support';

/**
 * "How to connect", opened from the green room's Need help? (owner,
 * 2026-11-12). Riverside's and Zoom's pre-join help keep the answers on the
 * page you are stuck on, in short steps per browser, with a person to ask
 * last; sending people to a contact form first lost them. Six short
 * sections, the browser you are on picked already.
 */

const BROWSERS = Object.keys(BROWSER_LABEL) as BrowserName[];

interface ConnectHelpProps {
  open: boolean;
  onClose: () => void;
  sound: { state: AudioClockState; checking: boolean; recheck: () => void };
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="py-4">
      <h3 className="text-[15px] font-semibold text-black">{title}</h3>
      <div className="mt-1.5 text-[14px] leading-snug text-[#4A4E55]">{children}</div>
    </section>
  );
}

function AllowSteps() {
  const [browser, setBrowser] = useState<BrowserName>('chrome');
  useEffect(() => { setBrowser(detectBrowser()); }, []);
  return (
    <>
      <div className={`${SEGMENTED} mb-2 flex-wrap`} role="group" aria-label="Your browser">
        {BROWSERS.map((b) => (
          <button key={b} type="button" aria-pressed={b === browser} onClick={() => setBrowser(b)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{BROWSER_LABEL[b]}</button>
        ))}
      </div>
      <ol className="list-decimal space-y-1 pl-5">
        {BROWSER_STEPS[browser].map((step) => <li key={step}>{step}</li>)}
      </ol>
    </>
  );
}

function SoundSteps({ sound }: Pick<ConnectHelpProps, 'sound'>) {
  const status = sound.checking ? 'Checking…' : sound.state === 'stalled' ? 'Your sound is paused right now.' : sound.state === 'running' ? 'Your sound is running.' : null;
  return (
    <>
      <p>If the mic level never moves, your computer’s sound may be paused. It happens on a laptop with the lid closed while its own speakers are still the output. Open the lid, or pick other speakers or headphones in your sound settings.</p>
      <div className="mt-2 flex items-center gap-3">
        <button type="button" onClick={sound.recheck} disabled={sound.checking} className={`${BTN_SECONDARY} !px-3.5 !py-1 !text-[13px]`}>Check again</button>
        {status && <span role="status" className="text-[13px] text-black">{status}</span>}
      </div>
    </>
  );
}

export function ConnectHelp({ open, onClose, sound }: ConnectHelpProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('keydown', esc); back?.focus(); };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex justify-end bg-black/30 p-4 max-sm:items-end max-sm:p-2" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <motion.div role="dialog" aria-modal="true" aria-labelledby="connect-help-title" initial={{ x: 16 }} animate={{ x: 0 }} className={`${DIALOG} flex max-h-full w-full max-w-[440px] flex-col max-sm:max-h-[88dvh]`}>
            <div className="flex items-start justify-between gap-3 px-6 pb-1 pt-5">
              <div>
                <h2 id="connect-help-title" className="font-tape-display text-[26px] font-medium leading-tight">How to connect</h2>
                <p className="mt-1 text-[14px] text-[#4A4E55]">Quick fixes for the usual snags.</p>
              </div>
              <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${TAP} ${FOCUS}`}><X size={18} /></button>
            </div>
            <div className="min-h-0 flex-1 divide-y divide-[#E3E5E8] overflow-y-auto px-6 pb-2">
              <Section title="Allow your camera and mic"><AllowSteps /></Section>
              <Section title="Choose your camera, mic and speakers">
                Under your preview, click the name of your camera, mic or speakers to pick another. You can change them inside the studio too.
              </Section>
              <Section title="Wear headphones">
                Without them, others can hear themselves echo through your speakers. Wired ones have the least delay.
              </Section>
              <Section title="Mic level not moving?"><SoundSteps sound={sound} /></Section>
              <Section title="On a phone?">
                Use Safari on an iPhone or Chrome on Android, not the browser inside Instagram or WhatsApp. <a href={guidePath('join-phone')} target="_blank" rel="noreferrer" className={`font-medium text-black underline underline-offset-2 ${FOCUS}`}>Joining from a phone</a>
              </Section>
              <Section title="Slow connection">
                Close other tabs and apps using the internet (video calls, uploads, cloud sync), move closer to your Wi-Fi or plug in a cable, and turn your camera off if it still stutters. Your own recording is still saved in full quality.
              </Section>
            </div>
            <p className="border-t border-[#E3E5E8] px-6 py-4 text-[14px] text-[#4A4E55]">
              Connecting a platform? <a href="/help/connect" target="_blank" rel="noreferrer" className={`font-medium text-black underline underline-offset-2 ${FOCUS}`}>All guides</a>. Still stuck? <button type="button" onClick={() => { onClose(); openSupportChat(); }} className={`rounded font-medium text-black underline underline-offset-2 ${FOCUS}`}>Talk to a person</button>
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
