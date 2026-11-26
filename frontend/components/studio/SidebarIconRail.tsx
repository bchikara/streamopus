'use client';

import { Users, MessageCircle, Music, MonitorPlay, Clapperboard, Vote, PenLine, Activity } from 'lucide-react';

/**
 * The studio's one side-panel switcher (Meet / Zoom pattern: a single panel
 * slot on the right, one tab open at a time, the active tab lit). Opening a
 * panel replaces the one that was open; clicking the lit tab closes it.
 * On phones it is a row of 44 px tabs above the stage (Meet's mobile call
 * screen keeps chat and people at the top). It sits in the flow, not over the
 * stage, so it never covers the producer's Program/People switch or the
 * notices pinned to the stage's top edge. A host can have eight tabs; on a
 * phone the row scrolls sideways instead of pushing the page wider.
 */

export type StudioPanel = 'people' | 'chat' | 'media' | 'stream' | 'show' | 'interact' | 'board' | 'health';

interface SidebarIconRailProps {
  /** Host or producer: may play media into the room. */
  canRun: boolean;
  active: StudioPanel | null;
  onToggle: (panel: StudioPanel) => void;
  /** Scenes only when something composed is made (lib/studio/sceneVisibility.ts); default shown. */
  showScenes?: boolean;
}

const TABS: ReadonlyArray<{ id: StudioPanel; label: string; Icon: typeof Users; runOnly?: boolean }> = [
  { id: 'people', label: 'People', Icon: Users },
  { id: 'chat', label: 'Chat', Icon: MessageCircle },
  { id: 'media', label: 'Sounds', Icon: Music, runOnly: true },
  { id: 'stream', label: 'Scenes', Icon: MonitorPlay, runOnly: true },
  { id: 'show', label: 'Show', Icon: Clapperboard, runOnly: true },
  // Polls and Q&A (components/studio/interact).
  { id: 'interact', label: 'Q&A', Icon: Vote },
  // The shared whiteboard's controls (components/studio/whiteboard); the board itself opens on the stage.
  { id: 'board', label: 'Board', Icon: PenLine, runOnly: true },
  // Stream health: destinations, output and guests' connections (components/studio/health).
  { id: 'health', label: 'Health', Icon: Activity, runOnly: true },
];

export function SidebarIconRail({ canRun, active, onToggle, showScenes = true }: SidebarIconRailProps) {
  return (
    <div
      role="tablist"
      aria-label="Studio panels"
      aria-orientation="vertical"
      className="flex w-16 shrink-0 flex-col items-center gap-1 self-start rounded-[22px] border-2 border-black bg-white py-2 max-sm:order-first max-sm:w-auto max-sm:max-w-full max-sm:flex-row max-sm:self-end max-sm:overflow-x-auto max-sm:rounded-full max-sm:px-1 max-sm:py-1"
    >
      {TABS.filter((t) => (canRun || !t.runOnly) && (showScenes || t.id !== 'stream')).map(({ id, label, Icon }) => {
        const on = active === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onToggle(id)}
            aria-label={label}
            className={`relative flex w-14 flex-col items-center gap-1 rounded-[14px] py-2 transition-colors max-sm:h-11 max-sm:w-11 max-sm:shrink-0 max-sm:justify-center max-sm:rounded-full max-sm:py-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-black ${on ? 'bg-black text-white' : 'text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black'}`}
          >
            <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
            <span className="text-[11px] font-medium leading-none max-sm:hidden">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
