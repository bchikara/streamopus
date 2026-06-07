'use client';

/**
 * Cue Badge — small status pill. Tones map to cue state tokens.
 */
type Tone = 'lime' | 'neutral' | 'success' | 'danger' | 'warn' | 'info';

const tones: Record<Tone, string> = {
  lime: 'bg-cue-lime/10 text-cue-lime border-cue-lime/30',
  neutral: 'bg-white/[0.06] text-cue-muted border-white/10',
  success: 'bg-cue-success/12 text-cue-success border-cue-success/30',
  danger: 'bg-cue-danger/12 text-cue-danger border-cue-danger/30',
  warn: 'bg-cue-warn/12 text-cue-warn border-cue-warn/30',
  info: 'bg-cue-info/12 text-cue-info border-cue-info/30',
};

export function Badge({
  tone = 'neutral', dot = false, className = '', children,
}: {
  tone?: Tone;
  dot?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-cockpit text-[11px] font-medium uppercase tracking-wider ${tones[tone]} ${className}`}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}
