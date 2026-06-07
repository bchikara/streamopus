'use client';

/**
 * LiveBadge — the one place red is allowed. A pulsing "LIVE" / "REC" indicator
 * for the cockpit. Red is the live/record signal; everything else stays calm.
 */
interface LiveBadgeProps {
  label?: string;
  variant?: 'live' | 'rec';
  className?: string;
}

export function LiveBadge({ label, variant = 'live', className = '' }: LiveBadgeProps) {
  const text = label ?? (variant === 'rec' ? 'REC' : 'LIVE');
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-signal-live/30 bg-signal-live/10 px-2.5 py-1 font-cockpit text-[11px] font-medium uppercase tracking-[0.14em] text-signal-live ${className}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-signal-live animate-live-pulse" />
      {text}
    </span>
  );
}
