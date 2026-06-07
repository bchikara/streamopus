'use client';

/**
 * LevelMeter — an animated audio-level readout (cyan = data signal). Decorative
 * by default (ambient bars), or driven by a `level` 0..1 for real metering.
 */
interface LevelMeterProps {
  bars?: number;
  level?: number; // 0..1; when set, renders a static level instead of ambient motion
  label?: string;
  className?: string;
}

export function LevelMeter({ bars = 14, level, label = '-6dB', className = '' }: LevelMeterProps) {
  const items = Array.from({ length: bars });
  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <div className="flex h-7 items-end gap-[3px]" aria-hidden>
        {items.map((_, i) => {
          // Static mode: fill bars up to `level`. Ambient mode: staggered pulse.
          const lit = level != null ? i / bars <= level : true;
          const h = level != null ? `${30 + (i / bars) * 70}%` : undefined;
          return (
            <span
              key={i}
              className={`w-[3px] origin-bottom rounded-sm ${
                lit ? 'bg-signal-data' : 'bg-ink-500'
              } ${level == null ? 'animate-meter' : ''}`}
              style={
                level == null
                  ? { animationDelay: `${(i % 7) * 90}ms`, height: '100%' }
                  : { height: h }
              }
            />
          );
        })}
      </div>
      <span className="font-cockpit text-[11px] tracking-wide text-ink-200">{label}</span>
    </div>
  );
}
