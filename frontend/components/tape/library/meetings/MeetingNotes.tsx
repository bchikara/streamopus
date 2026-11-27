'use client';

import { CheckSquare, ListChecks, Sparkles } from 'lucide-react';
import { NotSetUp } from '../../states/NotSetUp';

/**
 * Where the meeting's notes go: Summary, Decisions, Action items (Granola
 * and Claude Meetings lead the page with these, transcript below). They are
 * written by AI from the transcript, a separate tracker item
 * (mtg-notes-actions). Until the server has an AI key, each card says so
 * calmly, the same line other AI cards use (TakeMetadata.tsx), never an error.
 */

const CARDS = [
  { id: 'summary', title: 'Summary', Icon: Sparkles, what: 'a short summary of what was discussed' },
  { id: 'decisions', title: 'Decisions', Icon: CheckSquare, what: 'the decisions that were made' },
  { id: 'actions', title: 'Action items', Icon: ListChecks, what: 'who does what next' },
] as const;

export function MeetingNotes({ aiAvailable }: { aiAvailable: boolean }) {
  return (
    <section aria-label="Meeting notes" className="grid gap-3 md:grid-cols-3">
      {CARDS.map(({ id, title, Icon, what }) => (
        <div key={id} data-testid={`meeting-notes-${id}`} className="rounded-[20px] border-[1.5px] border-[#E3E5E8] bg-white p-4">
          <h2 className="flex items-center gap-2 text-[16px] font-semibold"><Icon size={16} aria-hidden /> {title}</h2>
          {aiAvailable
            ? <p className="mt-2 text-[14px] text-[#4A4E55]">Cue will write {what} from the transcript. Coming soon.</p>
            : <NotSetUp className="mt-2 text-[14px] text-[#4A4E55]" what="AI writing" fallback="The full transcript is below." />}
        </div>
      ))}
    </section>
  );
}
