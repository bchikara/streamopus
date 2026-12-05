'use client';

import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Loader2, WifiOff, Check } from 'lucide-react';

/**
 * Per-tile connection state — Discord/FaceTime pattern: the feedback lives ON
 * the affected participant, not over the whole room, so one person's bad
 * connection never implies the session is down.
 *
 * Borrowed decisions:
 *  - FaceTime: keep the last good frame visible and merely dim it. The frozen
 *    frame IS the signal; covering it with an opaque panel (what this used to
 *    do) throws away the most informative pixel on screen and reads as a crash.
 *  - Meet: escalate with duration. A sub-second blip gets no UI at all —
 *    flashing chrome on every renegotiation is what makes a call feel unstable.
 *  - Discord: state is a compact badge on the tile, never a room-level layer.
 *
 * Deliberately absent: attempt counters, error codes, progress bars, and
 * anything red — a routine reconnect is `cue-warn`, not danger.
 */

/** Sub-second blips are invisible; only a sustained drop earns UI. */
const ESCALATE_AFTER_MS = 1500;
/** How long the "back" confirmation lingers. */
const RESTORED_MS = 1200;

export type TileConnection = 'connected' | 'weak' | 'connecting' | 'reconnecting' | 'lost';

interface TileConnectionStateProps {
  state: TileConnection;
  name: string;
  /** Local tile never shows remote-connection chrome. */
  isLocal?: boolean;
}

export function TileConnectionState({ state, name, isLocal = false }: TileConnectionStateProps) {
  const isDown = state === 'reconnecting' || state === 'connecting' || state === 'lost';

  // Escalation: hold back the overlay until the drop has lasted long enough.
  const [escalated, setEscalated] = useState(false);
  useEffect(() => {
    if (!isDown) {
      setEscalated(false);
      return;
    }
    if (state === 'lost') {
      setEscalated(true);
      return;
    }
    const t = setTimeout(() => setEscalated(true), ESCALATE_AFTER_MS);
    return () => clearTimeout(t);
  }, [isDown, state]);

  // Resolved state — the one everybody skips. Only fires if we actually showed
  // a drop, so a silent blip doesn't produce a pointless "Reconnected" flash.
  const [restored, setRestored] = useState(false);
  const wasEscalated = useRef(false);
  useEffect(() => {
    if (escalated) {
      wasEscalated.current = true;
      setRestored(false);
      return;
    }
    if (wasEscalated.current && state === 'connected') {
      wasEscalated.current = false;
      setRestored(true);
      const t = setTimeout(() => setRestored(false), RESTORED_MS);
      return () => clearTimeout(t);
    }
  }, [escalated, state]);

  if (isLocal) return null;

  const showOverlay = escalated && isDown;

  return (
    <>
      {/* Dim the last good frame rather than hiding it (FaceTime). */}
      <AnimatePresence>
        {showOverlay && (
          <motion.div
            key="dim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            className="pointer-events-none absolute inset-0 z-10 rounded-[20px] bg-black/45"
          />
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait">
        {showOverlay && (
          <motion.div
            key="state"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2"
          >
            {state === 'lost' ? (
              <div className="flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white py-2 pl-3 pr-4 shadow-[0_4px_0_0_#000]">
                <WifiOff size={14} className="flex-shrink-0 text-[#C42A14]" />
                <span className="text-xs font-medium text-black">
                  {name} lost connection
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white py-2 pl-3 pr-4 shadow-[0_4px_0_0_#000]">
                <Loader2 size={14} className="flex-shrink-0 animate-spin text-black" />
                <span className="text-xs font-medium text-black">
                  {state === 'connecting' ? 'Connecting' : 'Reconnecting'}
                </span>
              </div>
            )}
          </motion.div>
        )}

        {restored && (
          <motion.div
            key="restored"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2"
          >
            <div className="flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white py-2 pl-3 pr-4 shadow-[0_4px_0_0_#000]">
              <Check size={14} className="flex-shrink-0 text-black" />
              <span className="text-xs font-medium text-black">Back</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Weak connection: a corner badge only. Never dim a working stream. On touch screens (no hover) the pin button
          is always shown there, so the badge shrinks to a dot on the pin's corner instead of covering it. */}
      {state === 'weak' && !showOverlay && (
        <div role="img" aria-label="Weak connection" title="Weak connection" className="pointer-events-none absolute right-3 top-3 z-20 flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-2 py-1 [@media(hover:none)]:right-1.5 [@media(hover:none)]:top-1.5 [@media(hover:none)]:p-1">
          <span className="h-1.5 w-1.5 rounded-full bg-[#FFB020] [@media(hover:none)]:h-2 [@media(hover:none)]:w-2" />
          <span aria-hidden className="text-[10px] font-medium uppercase tracking-wide text-black [@media(hover:none)]:hidden">Weak</span>
        </div>
      )}
    </>
  );
}
