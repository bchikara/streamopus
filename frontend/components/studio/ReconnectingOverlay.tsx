'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Loader2, WifiOff, RotateCw, LogOut } from 'lucide-react';
import { StatusPill } from '@/components/cue/StatusPill';
import { useOverlayMotion } from '@/components/cue/overlay';

/**
 * Connection-state surface for the studio — the single one. Deliberately an
 * escalation ladder rather than one modal, because a reconnect at attempt 1 is
 * routine and usually resolves in under two seconds:
 *
 *   attempts 1-2   silent (the ControlBar's ConnectionIndicator already shows it)
 *   attempts 3+    non-blocking pill, top-center — the room stays visible, which
 *                  is what an anxious host needs to see
 *   gave up        full-screen — the only state that has earned blocking the view
 *
 * Blocking the room for a routine retry is what made this read as a fatal error.
 */

const QUIET_ATTEMPTS = 2; // resolve-in-silence window

interface ReconnectingOverlayProps {
  isVisible: boolean;
  attempt: number;
  maxAttempts: number;
  /** Real cause when known (offline / server drop / ICE). Never restate the title. */
  reason?: string;
  onCancel?: () => void;
}

export default function ReconnectingOverlay({
  isVisible,
  attempt,
  maxAttempts,
  reason,
  onCancel,
}: ReconnectingOverlayProps) {
  const gaveUp = isVisible && attempt >= maxAttempts;
  const showPill = isVisible && !gaveUp && attempt > QUIET_ATTEMPTS;

  return (
    <>
      <StatusPill
        open={showPill}
        tone="warn"
        icon={<Loader2 size={15} className="animate-spin" />}
        label="Reconnecting"
        detail={`attempt ${attempt} of ${maxAttempts}`}
        action={onCancel ? { label: 'Leave', onClick: onCancel } : undefined}
        // Below the studio's top bar, so it never covers the recording / live status line there.
        className="!top-[72px] max-sm:!top-[112px]"
      />

      <ConnectionLostDialog gaveUp={gaveUp} reason={reason} onCancel={onCancel} />
    </>
  );
}

/**
 * Terminal state only. Full-screen is appropriate here: the session is over
 * until the user acts, so the room behind it is no longer useful information.
 *
 * Deliberately NOT built on `cue/Modal`: this is the one dialog that must not be
 * dismissable. Modal always wires Esc + backdrop-click + a close button, which
 * would drop the user into a dead room with no way back in. Terminal states
 * require a decision (rejoin or leave), so escape hatches are the wrong default.
 */
function ConnectionLostDialog({
  gaveUp,
  reason,
  onCancel,
}: {
  gaveUp: boolean;
  reason?: string;
  onCancel?: () => void;
}) {
  const [reloading, setReloading] = useState(false);
  const motionProps = useOverlayMotion();

  useEffect(() => {
    if (!gaveUp) setReloading(false);
  }, [gaveUp]);

  return (
    <AnimatePresence>
      {gaveUp && (
        <motion.div
          style={{ zIndex: 'var(--z-dialog)' }}
          className="fixed inset-0 flex items-center justify-center p-6"
          {...motionProps.backdrop}
        >
          <div className="absolute inset-0 bg-black/45 backdrop-blur-[2px]" />

          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="connection-lost-title"
            className="relative w-full max-w-md rounded-[24px] border-2 border-black bg-white p-7 text-black shadow-[0_4px_0_0_#000]"
            {...motionProps.panel}
          >
            <span className="grid h-11 w-11 place-items-center rounded-full border-[1.5px] border-black bg-[#FF3B1F] text-white">
              <WifiOff size={20} />
            </span>

            <h2
              id="connection-lost-title"
              className="mt-5 font-tape-display text-[24px] font-medium leading-tight text-black"
            >
              We lost the connection
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-[#4A4E55]">
              We couldn’t get you back into the studio.{' '}
              {reason
                ? reason
                : 'This is usually your network rather than anything on your side of the recording.'}
            </p>

            <div className="mt-5 rounded-[16px] bg-[#F6F7F8] p-4">
              <p className="text-[13px] font-semibold text-black">Worth trying, in order</p>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-[13px] leading-relaxed text-[#4A4E55]">
                <li>Check your internet connection, then rejoin</li>
                <li>Turn off any VPN or proxy and try again</li>
                <li>Switch to a wired network or a different Wi-Fi band</li>
              </ul>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                onClick={() => {
                  setReloading(true);
                  window.location.reload();
                }}
                disabled={reloading}
                className="flex flex-1 items-center justify-center gap-2 rounded-full border-2 border-black bg-[#C7F000] px-4 py-2.5 text-[14px] font-semibold text-black shadow-[0_3px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black disabled:opacity-70"
              >
                {reloading ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <RotateCw size={15} />
                )}
                {reloading ? 'Rejoining…' : 'Rejoin studio'}
              </button>
              {onCancel && (
                <button
                  onClick={onCancel}
                  className="flex items-center justify-center gap-2 rounded-full border-[1.5px] border-black bg-white px-4 py-2.5 text-[14px] font-medium text-black transition-colors hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
                >
                  <LogOut size={15} />
                  Leave
                </button>
              )}
            </div>

            <p className="mt-4 text-center text-[13px] text-[#4A4E55]">
              Anything already recorded is stored locally and still uploads.
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
