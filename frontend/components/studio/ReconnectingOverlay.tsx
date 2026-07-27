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
          <div className="absolute inset-0 bg-cue-bg/80 backdrop-blur-md" />

          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="connection-lost-title"
            className="relative w-full max-w-md rounded-cue-xl border border-white/[0.08] bg-cue-surface p-7 shadow-cue-panel"
            {...motionProps.panel}
          >
            <span className="grid h-11 w-11 place-items-center rounded-cue bg-cue-danger/15 text-cue-danger">
              <WifiOff size={20} />
            </span>

            <h2
              id="connection-lost-title"
              className="mt-5 font-display text-xl font-medium tracking-tight text-cue-text"
            >
              We lost the connection
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-cue-muted">
              We couldn’t get you back into the studio.{' '}
              {reason
                ? reason
                : 'This is usually your network rather than anything on your side of the recording.'}
            </p>

            <div className="mt-5 rounded-cue border border-white/[0.06] bg-cue-raised/60 p-4">
              <p className="text-xs font-medium text-cue-text">Worth trying, in order</p>
              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-cue-muted">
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
                className="flex flex-1 items-center justify-center gap-2 rounded-cue bg-cue-lime px-4 py-2.5 text-sm font-semibold text-cue-ink transition-[filter] hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 disabled:opacity-70"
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
                  className="flex items-center justify-center gap-2 rounded-cue border border-white/[0.08] px-4 py-2.5 text-sm font-medium text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                >
                  <LogOut size={15} />
                  Leave
                </button>
              )}
            </div>

            <p className="mt-4 text-center text-xs text-cue-faint">
              Anything already recorded is stored locally and still uploads.
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
