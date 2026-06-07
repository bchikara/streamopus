'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * IntentPrompt — the hero of the redesign and the single mechanic that recurs
 * post-login: "What do you want to make?" A calm input with a cycling
 * typewriter placeholder, a scarce-orange caret, and quick intent chips.
 *
 * Controlled-ish: `onSubmit(intent)` fires on Enter or chip click. The cycling
 * placeholder pauses while the user is typing/focused.
 */
export interface IntentOption {
  id: string;
  label: string;
  example: string; // the full sentence typed into the placeholder
}

interface IntentPromptProps {
  options?: IntentOption[];
  onSubmit?: (value: string, option?: IntentOption) => void;
  onChipSelect?: (option: IntentOption) => void;
  className?: string;
}

export const DEFAULT_INTENTS: IntentOption[] = [
  { id: 'live', label: 'go live', example: 'go live to YouTube with a guest…' },
  { id: 'podcast', label: 'record a podcast', example: 'record a podcast with a remote guest in studio quality…' },
  { id: 'reel', label: 'make a reel', example: 'turn my last call into 5 captioned reels…' },
  { id: 'community', label: 'host a call', example: 'host a community call for my members…' },
  { id: 'explore', label: 'explore', example: 'just show me around…' },
];

const TYPE_MS = 42;
const ERASE_MS = 22;
const HOLD_MS = 1400;

export function IntentPrompt({
  options = DEFAULT_INTENTS,
  onSubmit,
  onChipSelect,
  className = '',
}: IntentPromptProps) {
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [typed, setTyped] = useState('');
  const idxRef = useRef(0);
  const charRef = useRef(0);
  const erasingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const paused = focused || value.length > 0;

  // Deterministic typewriter cycling through the example intents.
  useEffect(() => {
    if (paused) {
      if (timerRef.current) clearTimeout(timerRef.current);
      return;
    }

    const tick = () => {
      const example = options[idxRef.current % options.length].example;

      if (!erasingRef.current) {
        charRef.current += 1;
        setTyped(example.slice(0, charRef.current));
        if (charRef.current >= example.length) {
          erasingRef.current = true;
          timerRef.current = setTimeout(tick, HOLD_MS);
          return;
        }
        timerRef.current = setTimeout(tick, TYPE_MS);
      } else {
        charRef.current -= 1;
        setTyped(example.slice(0, Math.max(0, charRef.current)));
        if (charRef.current <= 0) {
          erasingRef.current = false;
          idxRef.current += 1;
        }
        timerRef.current = setTimeout(tick, ERASE_MS);
      }
    };

    timerRef.current = setTimeout(tick, TYPE_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [paused, options]);

  const submit = () => {
    const v = value.trim();
    if (!v) return;
    onSubmit?.(v);
  };

  return (
    <div className={`w-full ${className}`}>
      <div
        className={`ck-focus-flame group relative flex items-center gap-3 rounded-2xl border border-white/10 bg-ink-800/80 px-5 py-4 backdrop-blur-xl transition-colors ${
          focused ? 'border-flame-500/55' : ''
        }`}
        tabIndex={-1}
      >
        <span className="font-cockpit text-flame-500 text-lg select-none">›</span>

        <div className="relative flex-1">
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            className="w-full bg-transparent font-cockpit text-base text-ink-100 outline-none placeholder:text-transparent caret-flame-500"
            placeholder="What do you want to make?"
            aria-label="What do you want to make?"
          />
          {/* Animated placeholder shown only when empty + unfocused. */}
          {!paused && (
            <div className="pointer-events-none absolute inset-0 flex items-center font-cockpit text-base text-ink-300">
              <span>{typed}</span>
              <span className="ml-0.5 inline-block h-[1.1em] w-[2px] translate-y-[1px] bg-flame-500 animate-caret" />
            </div>
          )}
        </div>

        <button
          onClick={submit}
          className="shrink-0 rounded-lg border border-flame-500/40 bg-flame-500/10 px-3 py-1.5 font-cockpit text-xs uppercase tracking-wider text-flame-400 transition-colors hover:bg-flame-500/20"
        >
          ⏎ start
        </button>
      </div>

      {/* Quick intent chips */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {options.map((o) => (
          <button
            key={o.id}
            onClick={() => {
              onChipSelect?.(o);
              onSubmit?.(o.example, o);
            }}
            className="rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 font-cockpit text-[13px] text-ink-200 transition-all hover:border-flame-500/40 hover:text-ink-100"
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
