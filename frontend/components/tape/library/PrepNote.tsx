import { AlertTriangle, Loader2 } from 'lucide-react';
import type { LibraryTake, TakePrep } from './data';

/**
 * An added file on its way to the editor, in words. Frame.io and Descript show
 * "Processing" with progress on the item itself and open it the moment it can
 * play; same here: the Edit button appears as soon as the file is editable,
 * this note stands in for it until then. One calm line; red only when the
 * file cannot be used.
 */

function preparingText(p: TakePrep): string {
  if (p.multitrack === 'uploading') return 'Waiting for every file to arrive…';
  if (p.multitrack === 'syncing') return 'Syncing by sound…';
  return p.progress !== undefined && p.progress > 0 ? `Preparing for editing… ${p.progress}%` : 'Preparing for editing…';
}

/** In place of the Edit button on a take's page. */
export function PrepStatus({ prep }: { prep: TakePrep }) {
  if (prep.state === 'error') {
    return <p role="alert" className="flex items-start gap-2 rounded-[16px] bg-[#FFF1EE] p-3 text-[14px] text-[#C42A14]"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden /> {prep.error || 'This file could not be read.'}</p>;
  }
  if (prep.editable) return null;
  return (
    <p role="status" className="flex items-center gap-2 rounded-[16px] bg-[#F6F7F8] p-3 text-[14px] text-[#4A4E55]">
      <Loader2 size={16} className="shrink-0 animate-spin" aria-hidden /> {preparingText(prep)} Editing opens here when it is ready.
    </p>
  );
}

/** A short line for the Library's rows and cards: shown only while an added file is not editable yet, or failed. */
export function PrepBadge({ takes }: { takes: LibraryTake[] }) {
  const failed = takes.find((t) => t.prep?.state === 'error');
  if (failed) return <span className="flex items-center gap-1.5 font-medium text-[#C42A14]"><AlertTriangle size={15} aria-hidden /> Could not be read</span>;
  const waiting = takes.find((t) => t.prep && !t.prep.editable);
  if (!waiting?.prep) return null;
  return <span className="flex items-center gap-1.5 text-[#4A4E55]"><Loader2 size={15} className="animate-spin" aria-hidden /> {preparingText(waiting.prep)}</span>;
}
