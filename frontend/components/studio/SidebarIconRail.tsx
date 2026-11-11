'use client';

import { Users, MessageCircle, Music, MonitorPlay } from 'lucide-react';

/**
 * The studio's one side-panel switcher (Meet / Zoom pattern: a single panel
 * slot on the right, one tab open at a time, the active tab lit). Opening a
 * panel replaces the one that was open; clicking the lit tab closes it.
 */

export type StudioPanel = 'people' | 'chat' | 'media' | 'stream';

interface SidebarIconRailProps {
  /** Host or producer: may play media into the room. */
  canRun: boolean;
  /** Join-request badge is for the host, who approves them. */
  isHost: boolean;
  active: StudioPanel | null;
  joinRequestCount: number;
  onToggle: (panel: StudioPanel) => void;
}

const TABS: ReadonlyArray<{ id: StudioPanel; label: string; Icon: typeof Users; runOnly?: boolean }> = [
  { id: 'people', label: 'People', Icon: Users },
  { id: 'chat', label: 'Chat', Icon: MessageCircle },
  { id: 'media', label: 'Media', Icon: Music, runOnly: true },
  { id: 'stream', label: 'Stream', Icon: MonitorPlay, runOnly: true },
];

export function SidebarIconRail({ canRun, isHost, active, joinRequestCount, onToggle }: SidebarIconRailProps) {
  return (
    <div
      role="tablist"
      aria-label="Studio panels"
      aria-orientation="vertical"
      className="fixed right-0 top-1/2 -translate-y-1/2 w-14 bg-cue-surface/80 backdrop-blur-xl border-l border-white/[0.08] flex flex-col items-center py-5 gap-5 z-50 rounded-l-cue-xl shadow-cue-panel"
    >
      {TABS.filter((t) => canRun || !t.runOnly).map(({ id, label, Icon }) => {
        const on = active === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onToggle(id)}
            className={`relative flex flex-col items-center gap-0.5 rounded-cue transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 ${on ? 'text-cue-lime' : 'text-cue-muted hover:text-cue-text'}`}
          >
            <Icon className="w-4 h-4" aria-hidden="true" />
            <span className="text-[9px]">{label}</span>
            {id === 'people' && isHost && joinRequestCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 bg-cue-danger text-cue-text text-[10px] font-bold rounded-full flex items-center justify-center">
                {joinRequestCount}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
