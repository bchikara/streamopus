'use client';

/**
 * Cue surface primitives, Card / Panel, in the light tape look (components/tape/ui.ts).
 * `interactive` adds hover lift for clickable cards.
 */
export function Card({
  className = '', interactive = false, children, ...props
}: React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  return (
    <div
      className={`rounded-[20px] border-[1.5px] border-black bg-white text-black ${
        interactive ? 'transition-colors hover:bg-[#F6F7F8]' : ''
      } ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

/** Larger elevated panel (modals, hero tiles) with deep shadow. */
export function Panel({ className = '', children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`rounded-[24px] border-2 border-black bg-white text-black shadow-[0_6px_0_0_#000] ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

/** Section header used inside cards (title + optional action). */
export function CardHeader({
  title, action, className = '',
}: { title: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={`flex items-center justify-between border-b border-[#E3E5E8] px-5 py-4 ${className}`}>
      <h3 className="font-tape-display text-lg font-semibold tracking-tight text-black">{title}</h3>
      {action}
    </div>
  );
}
