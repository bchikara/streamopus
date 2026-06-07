'use client';

import type { ReactNode } from 'react';

/**
 * ModulePanel — a single cockpit instrument tile. Carries a title, an optional
 * status dot, body content, and the signature `//replaces X` caption that makes
 * the "one platform kills your whole shelf of tools" message land quietly.
 *
 * `state` drives the assemble/dim/lift choreography:
 *  - 'idle'      : resting
 *  - 'assemble'  : snaps into place (used when the hero builds the cockpit)
 *  - 'focused'   : lifts forward (the active intent)
 *  - 'dimmed'    : recedes (siblings of the focused panel)
 */
type PanelState = 'idle' | 'assemble' | 'focused' | 'dimmed';

interface ModulePanelProps {
  title: string;
  replaces?: string;
  status?: { label: string; tone: 'data' | 'ready' | 'live' | 'warn' };
  state?: PanelState;
  /** Stagger index for the assemble animation. */
  index?: number;
  className?: string;
  children?: ReactNode;
}

const TONE: Record<NonNullable<ModulePanelProps['status']>['tone'], string> = {
  data: 'bg-signal-data',
  ready: 'bg-signal-ready',
  live: 'bg-signal-live',
  warn: 'bg-signal-warn',
};

export function ModulePanel({
  title,
  replaces,
  status,
  state = 'idle',
  index = 0,
  className = '',
  children,
}: ModulePanelProps) {
  const stateClass =
    state === 'assemble'
      ? 'animate-assemble'
      : state === 'focused'
        ? 'animate-lift ring-1 ring-flame-500/30'
        : state === 'dimmed'
          ? 'opacity-35 saturate-50 transition-all duration-500 ease-cockpit'
          : 'transition-all duration-500 ease-cockpit';

  return (
    <div
      className={`ck-panel p-4 ${stateClass} ${className}`}
      style={state === 'assemble' ? { animationDelay: `${index * 90}ms` } : undefined}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-cockpit text-[12px] font-medium uppercase tracking-[0.16em] text-ink-100">
          {title}
        </h3>
        {status && (
          <span className="inline-flex items-center gap-1.5 font-cockpit text-[10px] uppercase tracking-wider text-ink-200">
            <span className={`h-1.5 w-1.5 rounded-full ${TONE[status.tone]}`} />
            {status.label}
          </span>
        )}
      </div>

      {children && <div className="mt-3">{children}</div>}

      {replaces && (
        <div className="ck-replaces mt-3 pt-3 border-t border-white/[0.06]">
          // replaces {replaces}
        </div>
      )}
    </div>
  );
}
