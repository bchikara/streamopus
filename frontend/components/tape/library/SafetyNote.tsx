import { AlertTriangle, Check, Loader2 } from 'lucide-react';

/** Whether every track of a session is safe, in words (the question creators worry about most). */
export function SafetyNote({ tracks, ready, failed }: { tracks: number; ready: number; failed: number }) {
  if (failed > 0) return <span className="flex items-center gap-1.5 font-medium text-[#C42A14]"><AlertTriangle size={15} aria-hidden /> {failed} track{failed === 1 ? '' : 's'} failed</span>;
  if (ready < tracks) return <span className="flex items-center gap-1.5 text-[#4A4E55]"><Loader2 size={15} className="animate-spin" aria-hidden /> Still saving</span>;
  if (tracks === 0) return <span className="text-[#6B6F76]">No tracks</span>;
  return (
    <span className="flex items-center gap-1.5 font-medium">
      <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#C7F000]"><Check size={11} strokeWidth={3} aria-hidden /></span>
      {tracks === 1 ? 'Track safe' : `All ${tracks} tracks safe`}
    </span>
  );
}
