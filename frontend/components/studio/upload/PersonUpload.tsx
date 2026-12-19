'use client';

import { Check } from 'lucide-react';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { useStageUploads } from '@/lib/studio/stageStore';
import { personUploadLabel, stillUploading, UPLOAD_REPORT_FRESH_MS, type UploadReport } from '@/lib/recording/uploadProgress';

/**
 * Each recorded person's upload as the host and producers see it in the People
 * panel: "Uploading 64%", "Saved", "Upload failed", and "Waiting for Sam's
 * upload" over the list. Descript's recording room lists every participant's
 * upload status for the producer; Riverside shows the host which guests are
 * still uploading after a take. Here it comes from each person's own browser
 * (socket `upload-status`, hooks/useUploadStatusReport.ts).
 */

export function PersonUploadTag({ report, name }: { report: UploadReport | null | undefined; name: string }) {
  const label = personUploadLabel(report);
  if (!label) return null;
  const tone = label.tone === 'failed'
    ? 'border-[#C42A14] text-[#C42A14]'
    : label.tone === 'safe' ? 'border-black bg-[#C7F000] text-black' : 'border-[#C9CDD2] bg-white text-[#4A4E55]';
  return (
    <span data-testid="person-upload" aria-label={`${name}: ${label.text}`} className={`inline-flex shrink-0 items-center gap-1 rounded-full border-[1.5px] px-2 py-0.5 text-[11px] font-semibold tabular-nums ${tone}`}>
      {label.tone === 'safe' && <Check size={11} strokeWidth={3} aria-hidden="true" />}
      {label.text}
    </span>
  );
}

/** Reports recent enough to trust; someone who left mid-upload drops out after a few seconds. */
export function useFreshUploads(): Record<string, UploadReport> {
  const uploads = useStageUploads();
  const now = Date.now();
  const fresh: Record<string, UploadReport> = {};
  for (const [id, r] of Object.entries(uploads)) if (now - r.at <= UPLOAD_REPORT_FRESH_MS) fresh[id] = r;
  return fresh;
}

/** Names of the people in the room whose upload is still running (host and producers only receive reports). */
export function useUploadingNames(participants: Map<string, StudioParticipant>): string[] {
  const uploads = useStageUploads();
  const people = Array.from(participants.values()).flatMap((p) => {
    const r = uploads[p.userId];
    return r ? [{ name: p.userName || 'A guest', report: r, at: r.at }] : [];
  });
  return stillUploading(people, Date.now());
}
