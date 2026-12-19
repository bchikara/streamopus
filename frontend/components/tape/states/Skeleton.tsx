/**
 * Loading placeholders shaped like the content that is coming (Linear's
 * issue rows, Vercel's deployment list, Stripe's tables): rows, cards and
 * lines in the place they will appear, so the page does not jump and never
 * reads as a blank grey box. They fade in after a beat, so a fast load shows
 * nothing at all, and hold still for people who turn motion off.
 */

const BONE = 'rounded-[8px] bg-[#ECEEF1] motion-safe:animate-pulse';

/** Fades in after 150 ms so quick loads do not flash. */
const APPEAR = 'motion-safe:animate-[cue-appear_200ms_ease-out_150ms_both]';

export function Bone({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`block ${BONE} ${className}`} />;
}

interface Labelled { label: string; className?: string }

/** A list of rows: a 16:9 frame, a title and a line of detail (Library, sessions). */
export function RowsSkeleton({ label, rows = 5, frame = true, className = '' }: Labelled & { rows?: number; frame?: boolean }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={`${APPEAR} ${className}`}>
      <ul className="-mx-2 space-y-1">
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="flex items-center gap-4 p-2 pr-4">
            {frame && <Bone className="aspect-video w-[112px] shrink-0 rounded-[12px]" />}
            <span className="min-w-0 flex-1 space-y-2">
              <Bone className="h-4" />
              <Bone className="h-3 w-2/5" />
            </span>
            <Bone className="hidden h-3 w-16 sm:block" />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A grid of cards with a picture on top (Setups). */
export function CardsSkeleton({ label, count = 3, className = '' }: Labelled & { count?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={`grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3 ${APPEAR} ${className}`}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-[18px] bg-[#F6F7F8] p-2">
          <Bone className="aspect-video w-full rounded-[12px]" />
          <div className="space-y-2 p-2 pt-3">
            <Bone className="h-4 w-1/2" />
            <Bone className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Lines of text (a transcript, a settings card, a side panel). */
export function LinesSkeleton({ label, lines = 4, className = '' }: Labelled & { lines?: number }) {
  const widths = ['w-full', 'w-11/12', 'w-4/5', 'w-2/3'];
  return (
    <div role="status" aria-busy="true" aria-label={label} className={`space-y-3 ${APPEAR} ${className}`}>
      {Array.from({ length: lines }, (_, i) => <Bone key={i} className={`h-3.5 ${widths[i % widths.length]}`} />)}
    </div>
  );
}

/** Home's call sheet: a section heading, then grouped take lines. */
export function SheetSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={`space-y-8 ${APPEAR}`}>
      {[3, 2].map((n, g) => (
        <section key={g}>
          <Bone className="h-5 w-40" />
          <div className="mt-4 space-y-3">
            {Array.from({ length: n }, (_, i) => (
              <div key={i} className="flex items-center gap-4 rounded-[18px] bg-[#F6F7F8] p-3">
                <Bone className="aspect-video w-[96px] shrink-0 rounded-[10px]" />
                <span className="min-w-0 flex-1 space-y-2"><Bone className="h-4 w-1/2" /><Bone className="h-3 w-1/3" /></span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** A full-screen tool (editor, scene editor) while it opens: its bars and canvas, not a grey wall. */
export function ToolSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={`fixed inset-0 flex flex-col bg-white ${APPEAR}`}>
      <div className="flex h-14 items-center gap-3 border-b border-[#E3E5E8] px-4"><Bone className="h-6 w-24" /><Bone className="ml-auto h-8 w-28 rounded-full" /></div>
      <div className="flex min-h-0 flex-1 gap-4 p-4">
        <div className="hidden w-[280px] shrink-0 space-y-3 md:block"><Bone className="h-4 w-1/2" /><Bone className="h-3" /><Bone className="h-3 w-4/5" /><Bone className="h-3 w-2/3" /></div>
        <div className="grid flex-1 place-items-center rounded-[16px] bg-[#F6F7F8]"><Bone className="aspect-video w-[min(70%,720px)] rounded-[12px] bg-[#E3E5E8]" /></div>
      </div>
      <div className="h-[180px] space-y-2 border-t border-[#E3E5E8] p-4"><Bone className="h-6 w-full" /><Bone className="h-6 w-5/6" /></div>
    </div>
  );
}

/** A session's page: its title, the player and the side column. */
export function SessionSkeleton({ label = 'Loading this session' }: { label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={`mt-4 ${APPEAR}`}>
      <Bone className="h-9 w-2/5" />
      <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Bone className="aspect-video w-full rounded-[20px]" />
        <div className="space-y-3"><Bone className="h-5 w-1/2" /><Bone className="h-3.5" /><Bone className="h-3.5 w-4/5" /><Bone className="h-3.5 w-2/3" /></div>
      </div>
    </div>
  );
}
