'use client';

import { useRecording } from '@/contexts/RecordingContext';
import { Circle, Pause } from 'lucide-react';
import { useEffect, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { CUE_EASE } from '@/components/cue/overlay';

export default function RecordingIndicator() {
  const { isRecording, recordingState, getRecordingDuration } = useRecording();
  const [duration, setDuration] = useState(0);
  const reduced = useReducedMotion();

  // Update duration every second when recording (freeze when paused)
  useEffect(() => {
    if (recordingState === 'recording') {
      // Update immediately
      setDuration(getRecordingDuration());

      // Then update every second while recording
      const interval = setInterval(() => {
        setDuration(getRecordingDuration());
      }, 1000);
      return () => clearInterval(interval);
    } else if (recordingState === 'paused') {
      // When paused, freeze at current duration
      setDuration(getRecordingDuration());
    } else {
      // Reset to 0 when idle
      setDuration(0);
    }
  }, [recordingState, getRecordingDuration]);

  // Format duration as HH:MM:SS
  const formatDuration = (ms: number) => {
    const seconds = Math.floor(ms / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    if (hours > 0) {
      return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    return `${minutes}:${secs.toString().padStart(2, '0')}`;
  };

  const visible = isRecording || recordingState === 'paused';
  const paused = recordingState === 'paused';

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="status"
          aria-live="polite"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.96 }}
          animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.96 }}
          transition={reduced ? { duration: 0.15 } : { duration: 0.25, ease: CUE_EASE }}
          style={{ zIndex: 'var(--z-ambient)' }}
          className="pointer-events-none fixed left-1/2 top-6 -translate-x-1/2"
        >
          <div className={`flex items-center gap-3 rounded-full border px-6 py-3 shadow-cue-card backdrop-blur-xl transition-colors ${
            paused
              ? 'border-cue-warn/30 bg-cue-warn/15'
              : 'border-cue-danger/30 bg-cue-danger/15'
          }`}>
            {/* Recording dot. The ping/pulse halo is a deliberate idle loop —
                it reads as "live" at a glance — but it is suppressed under
                prefers-reduced-motion. */}
            <div className="relative flex items-center justify-center">
              <Circle className={`h-3 w-3 fill-current ${paused ? 'text-cue-warn' : 'text-cue-danger'}`} />
              {!paused && !reduced && (
                <>
                  <span className="absolute inset-0 animate-ping rounded-full bg-cue-danger opacity-75" />
                  <span className="absolute inset-0 animate-pulse rounded-full bg-cue-danger opacity-50" />
                </>
              )}
            </div>

            <div className="flex items-center gap-3">
              <span className={`text-sm font-semibold ${paused ? 'text-cue-warn' : 'text-cue-danger'}`}>
                {paused ? (
                  <span className="flex items-center gap-2">
                    <Pause className="h-4 w-4" />
                    Paused
                  </span>
                ) : (
                  'Recording'
                )}
              </span>

              <span className="font-mono text-sm text-cue-text">
                {formatDuration(duration)}
              </span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
