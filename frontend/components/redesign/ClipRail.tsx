'use client';

/**
 * ClipRail — a horizontal rail of auto-generated clip thumbnails with a render
 * progress state. Represents the "record → auto reel/post" capability
 * (//replaces Opus Clip + an editor).
 */
interface Clip {
  id: string;
  label: string;
  rendering?: number; // 0..100; omit when done
}

interface ClipRailProps {
  clips?: Clip[];
  className?: string;
}

const DEFAULT_CLIPS: Clip[] = [
  { id: 'r1', label: 'reel_01' },
  { id: 'r2', label: 'reel_02' },
  { id: 'r3', label: 'reel_03', rendering: 78 },
];

export function ClipRail({ clips = DEFAULT_CLIPS, className = '' }: ClipRailProps) {
  return (
    <div className={`flex items-center gap-2.5 ${className}`}>
      {clips.map((c) => (
        <div
          key={c.id}
          className="relative h-16 w-9 shrink-0 overflow-hidden rounded-md border border-white/[0.08] bg-ink-700"
          title={c.label}
        >
          {/* 9:16 thumb stand-in */}
          <div className="absolute inset-0 bg-gradient-to-b from-ink-500/40 to-ink-800" />
          {c.rendering != null ? (
            <>
              <div
                className="absolute bottom-0 left-0 right-0 bg-flame-500/25"
                style={{ height: `${c.rendering}%` }}
              />
              {/* sweep shimmer while rendering */}
              <div className="absolute inset-0 overflow-hidden">
                <div className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent animate-sweep" />
              </div>
              <span className="absolute bottom-1 left-0 right-0 text-center font-cockpit text-[9px] text-flame-300">
                {c.rendering}%
              </span>
            </>
          ) : (
            <span className="absolute bottom-1 left-0 right-0 text-center font-cockpit text-[9px] text-signal-ready">
              ✓
            </span>
          )}
        </div>
      ))}
      <div className="ml-1 font-cockpit text-[11px] leading-tight text-ink-200">
        <div className="text-ink-100">auto-clips</div>
        <div className="text-ink-300">TikTok · Reels · Shorts</div>
      </div>
    </div>
  );
}
