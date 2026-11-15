import { AlertTriangle, Check, Loader2 } from 'lucide-react';

/**
 * Whether everything recorded is safe, in words (the question creators worry
 * about most). Counts files, not people: every person gets a camera file and a
 * mic file per take, so "143 tracks" read as wrong (owner, 2026-11-14). The
 * plain answer comes first; the file count is a quiet detail.
 */
export function SafetyNote({ tracks, ready, failed, showCount = false }: { tracks: number; ready: number; failed: number; showCount?: boolean }) {
  if (failed > 0) return <span className="flex items-center gap-1.5 font-medium text-[#C42A14]"><AlertTriangle size={15} aria-hidden /> {failed} file{failed === 1 ? '' : 's'} did not save</span>;
  if (ready < tracks) return <span className="flex items-center gap-1.5 text-[#4A4E55]"><Loader2 size={15} className="animate-spin" aria-hidden /> Still saving</span>;
  if (tracks === 0) return <span className="text-[#6B6F76]">Nothing recorded</span>;
  return (
    <span className="flex items-center gap-1.5 font-medium" title={tracks > 1 ? `${tracks} files: each person's camera and mic are saved as separate files for every take` : undefined}>
      <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#C7F000]"><Check size={11} strokeWidth={3} aria-hidden /></span>
      {tracks === 1 ? 'Saved' : 'Everything saved'}
      {showCount && tracks > 1 && <span className="font-normal text-[#6B6F76]">· {tracks} files</span>}
    </span>
  );
}
