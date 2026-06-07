'use client';

/**
 * Cue Tabs — controlled segmented tabs with a lime active indicator.
 */
export type TabItem = { id: string; label: string; icon?: React.ReactNode };

export function Tabs({
  items, value, onChange, className = '',
}: {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  return (
    <div className={`flex gap-1 border-b border-white/[0.08] ${className}`}>
      {items.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            onClick={() => onChange(t.id)}
            className={`relative flex items-center gap-2 px-4 py-3 text-sm font-medium transition-colors ${
              active ? 'text-cue-text' : 'text-cue-muted hover:text-cue-text'
            }`}
          >
            {t.icon}
            {t.label}
            {active && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-cue-lime" />}
          </button>
        );
      })}
    </div>
  );
}
