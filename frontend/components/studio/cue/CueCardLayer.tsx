'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, X } from 'lucide-react';
import { BTN_SECONDARY, FOCUS } from '@/components/tape/ui';
import { CUE_AUTO_HIDE_MS } from '@/lib/studio/cueCards';
import { CueComposer } from './CueComposer';
import type { CueCards, OutgoingCue } from './useCueCards';

/**
 * Cue cards on screen. Reference: StreamYard's @mention banner (a private
 * line that pops on one person's screen) and a floor manager's cue card:
 * one calm card near the top of the stage, read at a glance, gone by itself
 * after a few seconds. Never a modal, never red. The sender gets a small
 * receipt that turns to "Seen" when the card is dismissed.
 */

function IncomingCards({ cue }: { cue: CueCards }) {
  const still = useReducedMotion();
  return (
    <div className="pointer-events-none fixed left-1/2 top-[9.5rem] z-50 flex w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2" aria-live="polite">
      <AnimatePresence initial={false}>
        {cue.incoming.map((c) => (
          <motion.div key={c.id} role="status" data-testid="cue-card"
            initial={still ? false : { opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={still ? { opacity: 0 } : { opacity: 0, y: -8 }}
            className="pointer-events-auto relative overflow-hidden rounded-[18px] border-2 border-black bg-white shadow-[0_4px_0_0_#000]">
            <div className="flex items-start gap-3 px-4 pb-3 pt-3">
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold uppercase tracking-wide text-[#4A4E55]">Cue from {c.fromName}</p>
                <p className="mt-0.5 break-words font-tape-display text-[20px] font-medium leading-snug text-black">{c.text}</p>
              </div>
              <button type="button" onClick={() => cue.dismiss(c.id)} data-testid="cue-card-dismiss"
                className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px] max-sm:min-h-11 shrink-0`}>Got it</button>
            </div>
            {!still && (
              <motion.span aria-hidden="true" className="absolute bottom-0 left-0 h-[3px] bg-[#C7F000]"
                initial={{ width: '100%' }} animate={{ width: '0%' }} transition={{ duration: CUE_AUTO_HIDE_MS / 1000, ease: 'linear' }} />
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function receiptLine(r: OutgoingCue): string {
  if (r.status === 'refused') return r.message || 'Cue not sent.';
  if (r.status === 'seen') return `Seen by ${r.seenBy.join(', ')}`;
  return r.status === 'sending' ? 'Sending' : 'Sent';
}

function Receipts({ cue }: { cue: CueCards }) {
  if (cue.outgoing.length === 0) return null;
  return (
    <div className="pointer-events-none fixed right-4 top-[4.75rem] z-50 flex w-[min(20rem,calc(100vw-2rem))] flex-col items-end gap-2" aria-live="polite">
      {cue.outgoing.map((r) => (
        <div key={r.key} role="status" data-testid="cue-receipt" data-status={r.status}
          className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full border-[1.5px] border-black bg-white py-1.5 pl-3.5 pr-1.5 text-[13px] shadow-[0_3px_0_0_#000]">
          {r.status === 'seen' && <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#C7F000]"><Check size={12} aria-hidden="true" /></span>}
          <span className="min-w-0 truncate">
            {r.status === 'refused' ? receiptLine(r) : <>Cue to {r.toLabel}: <span className="text-[#4A4E55]">{r.text}</span> · <span className="font-semibold">{receiptLine(r)}</span></>}
          </span>
          <button type="button" onClick={() => cue.dropReceipt(r.key)} aria-label="Hide" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={13} /></button>
        </div>
      ))}
    </div>
  );
}

/** Mount once per studio view: incoming cards, the sender's receipts, and the composer. */
export function CueCardLayer({ cue }: { cue: CueCards }) {
  return (
    <>
      <IncomingCards cue={cue} />
      {cue.canSend && <Receipts cue={cue} />}
      {cue.canSend && <CueComposer cue={cue} />}
    </>
  );
}
