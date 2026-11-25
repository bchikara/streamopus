'use client';

import { Check } from 'lucide-react';
import { useMyUpload } from '@/lib/recording/uploadProgressStore';
import { selfUploadLine } from '@/lib/recording/uploadProgress';

/**
 * Your own recording after a take, in one calm line: "Uploading your
 * recording · 64% · about 1 min left · keep this tab open", then "Safe to
 * close". Pattern from Riverside's post-recording upload progress (each
 * person keeps the tab open until their local tracks are up, with a clear
 * done state; its most common complaint is guests closing too early) and
 * Descript's per-person upload status in the recording room. Red only when
 * part of the recording really did not upload.
 *
 * Shown in the top status line (host and guests), the backstage card and
 * the end-of-show screen; all read the same summary (lib/recording/uploadProgress.ts).
 * Mid-take it only speaks when the network drops or storage runs low, the way
 * Riverside keeps recording locally and says it will upload once back online.
 */
export function MyUploadLine({ className = '', wrap = false }: { className?: string; /** Let the words wrap (the end screen) instead of one truncated line. */ wrap?: boolean }) {
  const summary = useMyUpload();
  const line = selfUploadLine(summary);
  if (!line) return null;
  if (line.tone === 'failed') {
    return <span role="alert" data-testid="my-upload" data-phase={summary.phase} className={`text-[14px] font-medium text-[#C42A14] ${className}`}>{line.text}</span>;
  }
  if (line.tone === 'safe') {
    return (
      <span role="status" data-testid="my-upload" data-phase={summary.phase} className={`inline-flex items-center gap-1.5 text-[14px] font-medium text-black ${className}`}>
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000]" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>
        {line.text}
      </span>
    );
  }
  // Waiting on the network or storage: a calm note with no bar, since nothing is moving and nothing is lost.
  if (summary.phase === 'recording' || summary.offline) {
    return (
      <span role="status" aria-live="polite" data-testid="my-upload" data-phase={summary.phase} data-offline={summary.offline ? 'true' : undefined} className={`inline-flex min-w-0 items-center gap-2 text-[14px] text-[#4A4E55] ${className}`}>
        <span className="h-2 w-2 shrink-0 rounded-full bg-black/25" aria-hidden="true" />
        <span className={wrap ? 'min-w-0 text-left' : 'min-w-0 truncate'}>{line.text}</span>
      </span>
    );
  }
  const percent = summary.percent ?? 0;
  return (
    <span role="status" data-testid="my-upload" data-phase={summary.phase} className={`inline-flex min-w-0 items-center gap-2 text-[14px] tabular-nums text-[#4A4E55] ${className}`}>
      <span className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-[#E3E5E8]" aria-hidden="true">
        <span className="block h-full rounded-full bg-black transition-[width] duration-300" style={{ width: `${percent}%` }} />
      </span>
      <span className={wrap ? 'min-w-0 text-left' : 'min-w-0 truncate'}>{line.text}</span>
    </span>
  );
}
