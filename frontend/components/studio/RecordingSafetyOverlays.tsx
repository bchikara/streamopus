'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, CloudUpload, CheckCircle2, X } from 'lucide-react';
import { useRecording } from '@/contexts/RecordingContext';
import { RecordingState } from '@/lib/recording/RecordingStateMachine';
import { ACTIVE_RECORDING_KEY, recordingLiveInAnotherTab, type ActiveRecordingMarker } from '@/lib/recording/activeRecordingMarker';
import { logger } from '@/lib/logger';
import { useMyUpload } from '@/lib/recording/uploadProgressStore';
import { formatTimeLeft } from '@/lib/recording/uploadProgress';

const MARKER_MAX_AGE_MS = 6 * 60 * 60 * 1000; // markers older than 6h are stale, not a crash

/**
 * App-wide recording safety UI, mounted once by RecordingProvider:
 *
 * 1. Interrupted-recording banner — if a previous page load died mid-recording
 *    (crash/refresh), the persisted marker survives; on return we say so
 *    honestly instead of pretending nothing happened. The footage up to the
 *    last 2 s chunk is in the crash journal (lib/recording/takeJournal) and is
 *    uploaded on the next visit to that session's studio.
 * 2. Upload assurance pill — after Stop, blobs are still flying to R2. The
 *    pill shows saving progress and warns not to close the tab, then confirms.
 *    It follows the user across routes because the orchestrator is a singleton.
 */
export function RecordingSafetyOverlays() {
  const { isRecording, recordingState, uploadStats } = useRecording();

  /* ── 1. interrupted-recording banner ─────────────────────────────── */
  const [interrupted, setInterrupted] = useState<ActiveRecordingMarker | null>(null);

  useEffect(() => {
    // Evaluate once on mount. A marker with no live recording means the last
    // session died mid-recording; a stale marker is silently cleaned up. A take
    // still running in another tab of the app is not interrupted (Web Lock,
    // lib/recording/activeRecordingMarker).
    if (isRecording) return;
    let alive = true;
    void (async () => {
      try {
        const raw = localStorage.getItem(ACTIVE_RECORDING_KEY);
        if (!raw) return;
        const marker = JSON.parse(raw) as ActiveRecordingMarker;
        if (!marker?.startTime || Date.now() - marker.startTime > MARKER_MAX_AGE_MS) {
          localStorage.removeItem(ACTIVE_RECORDING_KEY);
          return;
        }
        if (await recordingLiveInAnotherTab()) return;
        if (alive) setInterrupted(marker);
      } catch (err) {
        logger.warn('Could not read interrupted-recording marker', err);
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only check; isRecording is handled by the effect below
  }, []);

  // Starting a fresh recording supersedes the old marker and the banner.
  useEffect(() => {
    if (isRecording) setInterrupted(null);
  }, [isRecording]);

  const dismissInterrupted = () => {
    try { localStorage.removeItem(ACTIVE_RECORDING_KEY); } catch { /* ignore */ }
    setInterrupted(null);
  };

  /* ── 2. upload assurance pill ────────────────────────────────────── */
  const pending = uploadStats.queued + uploadStats.uploading;
  const stopping = recordingState === RecordingState.STOPPING;
  const saving = !isRecording && (stopping || pending > 0);
  // Same numbers and words as the studio's status line (lib/recording/uploadProgress.ts).
  const mine = useMyUpload();
  const percent = mine.phase === 'uploading' || mine.phase === 'finishing' ? mine.percent : null;
  const left = formatTimeLeft(mine.secondsLeft);

  // Flash a confirmation once saving finishes (pending returns to 0).
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => {
    if (saving) { setJustSaved(false); return; }
    if (uploadStats.completed > 0) {
      setJustSaved(true);
      const t = setTimeout(() => setJustSaved(false), 5000);
      return () => clearTimeout(t);
    }
  }, [saving, uploadStats.completed]);

  // A failed upload must say so and STAY said. Previously the pill just
  // disappeared when uploads stopped being in-flight, so a failure looked
  // exactly like a success — the one outcome a recording product cannot be
  // ambiguous about. No auto-dismiss: this needs acknowledging.
  const [failed, setFailed] = useState(0);
  useEffect(() => {
    if (saving) { setFailed(0); return; }
    if (uploadStats.failed > 0) setFailed(uploadStats.failed);
  }, [saving, uploadStats.failed]);

  // Latched the same way as `failed`: the orchestrator clears its entries once
  // everything settles, so reading uploadStats directly at render time would
  // lose the count right as we need to show it.
  const [truncatedCount, setTruncatedCount] = useState(0);
  useEffect(() => {
    if (saving) { setTruncatedCount(0); return; }
    const t = uploadStats.truncated ?? 0;
    if (t > 0) setTruncatedCount(t);
  }, [saving, uploadStats.truncated]);

  return (
    <div
      aria-live="polite"
      style={{ zIndex: 'var(--z-assurance)' }}
      className="pointer-events-none fixed bottom-4 right-4 flex w-full max-w-sm flex-col items-end gap-2 max-sm:bottom-[calc(max(env(safe-area-inset-bottom),12px)+84px)] max-sm:left-3 max-sm:right-3 max-sm:w-auto"
    >
      <AnimatePresence>
        {interrupted && (
          <motion.div
            key="interrupted"
            role="status"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="pointer-events-auto w-full rounded-[16px] border-[1.5px] border-black bg-white p-4 shadow-[0_4px_0_0_#000]"
          >
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-full bg-[#FFF4D6] text-black">
                <AlertTriangle size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-black">A recording was interrupted</p>
                <p className="mt-1 text-xs leading-relaxed text-[#4A4E55]">
                  {interrupted.title ? `“${interrupted.title}” from` : 'A recording from'}{' '}
                  {new Date(interrupted.startTime).toLocaleString(undefined, { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' })}{' '}
                  didn’t finish: the page closed while recording. What was recorded up to then is kept
                  in this browser and is added to the recording when you go back into that session.
                </p>
              </div>
              <button
                onClick={dismissInterrupted}
                aria-label="Dismiss interrupted recording notice"
                className="flex-shrink-0 rounded-full p-1 text-[#6B6F76] transition-colors hover:bg-[#F6F7F8] hover:text-black focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
              >
                <X size={15} />
              </button>
            </div>
          </motion.div>
        )}

        {saving && (
          <motion.div
            key="saving"
            role="status"
            // In the studio the top status line already says "Saving"; one place only.
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="pointer-events-auto w-full rounded-[16px] border-[1.5px] border-black bg-white p-4 shadow-[0_4px_0_0_#000] [.tape-studio_&]:hidden"
          >
            <div className="flex items-center gap-3">
              <span className="relative grid h-9 w-9 flex-shrink-0 place-items-center rounded-full bg-[#F4FBD0] text-black">
                <CloudUpload size={17} />
                <span className="absolute inset-0 animate-ping rounded-full bg-[#C7F000]/20" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-black">
                  Uploading your recording{percent !== null ? ` · ${percent}%` : '…'}{left ? ` · ${left}` : ''}
                </p>
                <p className="text-xs text-[#4A4E55]">Keep this tab open until it says Safe to close.</p>
              </div>
            </div>
            {percent !== null && (
              <div className="mt-3 h-1 overflow-hidden rounded-full bg-[#E3E5E8]">
                <div className="h-full rounded-full bg-[#C7F000] transition-[width] duration-300" style={{ width: `${percent}%` }} />
              </div>
            )}
          </motion.div>
        )}

        {/* A truncated take uploaded fine but is INCOMPLETE, so it gets its own
            message. Showing "Recording saved · every track reached the cloud"
            here would be true about the upload and a lie about the recording. */}
        {!saving && justSaved && failed === 0 && truncatedCount > 0 && (
          <motion.div
            key="truncated"
            role="alert"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="pointer-events-auto w-full rounded-[16px] border-[1.5px] border-black bg-white p-4 shadow-[0_4px_0_0_#000]"
          >
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-full bg-[#FFF4D6] text-black">
                <AlertTriangle size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-black">Recording saved, but cut short</p>
                <p className="mt-1 text-xs leading-relaxed text-[#4A4E55]">
                  {truncatedCount === 1 ? 'A track' : `${truncatedCount} tracks`} stopped early
                  because the camera or mic feed dropped mid-recording. What was captured up to
                  that point is safe in the cloud — the rest wasn’t recorded.
                </p>
              </div>
            </div>
          </motion.div>
        )}

        {!saving && justSaved && failed === 0 && truncatedCount === 0 && (
          <motion.div
            key="saved"
            role="status"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="pointer-events-auto flex w-full items-center gap-3 rounded-[16px] border-[1.5px] border-black bg-white p-4 shadow-[0_4px_0_0_#000]"
          >
            <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-full bg-[#C7F000] text-black">
              <CheckCircle2 size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-black">Safe to close</p>
              <p className="text-xs text-[#4A4E55]">Your recording is saved. Every track reached the cloud.</p>
            </div>
          </motion.div>
        )}

        {!saving && failed > 0 && (
          <motion.div
            key="upload-failed"
            role="alert"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="pointer-events-auto w-full rounded-[16px] border-[1.5px] border-black bg-white p-4 shadow-[0_4px_0_0_#000]"
          >
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-full bg-[#FFF1EE] text-[#C42A14]">
                <AlertTriangle size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-black">
                  {failed === 1 ? "A track didn't finish uploading" : `${failed} tracks didn't finish uploading`}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#4A4E55]">
                  {uploadStats.completed > 0
                    ? 'The rest of the recording saved. '
                    : ''}
                  Keep this tab open and check your connection — you can retry from the recording’s
                  upload queue in Settings.
                </p>
              </div>
              <button
                onClick={() => setFailed(0)}
                aria-label="Dismiss upload failure notice"
                className="flex-shrink-0 rounded-full p-1 text-[#6B6F76] transition-colors hover:bg-[#F6F7F8] hover:text-black focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
              >
                <X size={15} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
