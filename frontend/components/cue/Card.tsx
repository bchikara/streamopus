'use client';

/**
 * Cue surface primitives — Card / Panel for grouping content on the dark theme.
 * `interactive` adds hover lift for clickable cards.
 */
export function Card({
  className = '', interactive = false, children, ...props
}: React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  return (
    <div
      className={`rounded-cue-lg border border-white/[0.08] bg-cue-surface ${
        interactive ? 'transition-colors hover:border-white/[0.16] hover:bg-white/[0.06]' : ''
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
      className={`rounded-cue-xl border border-cue-hair bg-cue-surface shadow-cue-panel [.tape-studio_&]:border-2 [.tape-studio_&]:border-black [.tape-studio_&]:shadow-[0_6px_0_0_#000] ${className}`}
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
    <div className={`flex items-center justify-between border-b border-white/[0.06] px-5 py-4 ${className}`}>
      <h3 className="font-display text-lg font-medium tracking-tight text-cue-text">{title}</h3>
      {action}
    </div>
  );
}
