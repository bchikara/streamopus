'use client';

import { Users, MessageCircle, Music, MonitorPlay, Clapperboard, Vote, PenLine, Activity, MoreHorizontal, Tv, SlidersHorizontal, FileText, AudioLines } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useMenu } from '@/lib/a11y/useMenu';
import { MENU, MENU_ITEM } from '@/components/tape/ui';

/**
 * The studio's one side-panel switcher (Meet / Zoom pattern: a single panel
 * slot on the right, one tab open at a time, the active tab lit). Opening a
 * panel replaces the one that was open; clicking the lit tab closes it.
 * On phones it is a row of 44 px tabs above the stage (Meet's mobile call
 * screen keeps chat and people at the top). It sits in the flow, not over the
 * stage, so it never covers the producer's Program/People switch or the
 * notices pinned to the stage's top edge.
 *
 * Meet and Zoom keep three to five panels in view and put the rest behind
 * "More" (docs/UX_IMPROVEMENT_BACKLOG.md U1): People, Chat, Scenes and Show
 * stay on the rail; Sounds, Polls and Q&A, Whiteboard and Stream health open
 * from the More tab's menu, named as their panel titles. The More tab is lit
 * while one of them is open.
 */

export type StudioPanel = 'people' | 'chat' | 'media' | 'mixer' | 'sound' | 'stream' | 'show' | 'interact' | 'audience' | 'board' | 'health' | 'transcript';

interface SidebarIconRailProps {
  /** Host or producer: may play media into the room. */
  canRun: boolean;
  active: StudioPanel | null;
  onToggle: (panel: StudioPanel) => void;
  /** Scenes only when something composed is made (lib/studio/sceneVisibility.ts); default shown. */
  showScenes?: boolean;
}

interface Tab { id: StudioPanel; label: string; Icon: typeof Users; runOnly?: boolean }

const TABS: ReadonlyArray<Tab> = [
  { id: 'people', label: 'People', Icon: Users },
  { id: 'chat', label: 'Chat', Icon: MessageCircle },
  { id: 'stream', label: 'Scenes', Icon: MonitorPlay, runOnly: true },
  { id: 'show', label: 'Show', Icon: Clapperboard, runOnly: true },
];

const MORE: ReadonlyArray<Tab> = [
  { id: 'media', label: 'Sounds', Icon: Music, runOnly: true },
  // Each person's, the soundboard's, music's and the master level in the stream (components/studio/mixer).
  { id: 'mixer', label: 'Mixer', Icon: SlidersHorizontal, runOnly: true },
  // Your mic processing and voice effect; for the crew also everyone's sound and "Say on stream" (components/studio/voice).
  { id: 'sound', label: 'Voice', Icon: AudioLines },
  // Polls and Q&A (components/studio/interact).
  { id: 'interact', label: 'Polls and Q&A', Icon: Vote },
  // The webinar's view-only people on the watch page: chat, hands, stage invites (components/studio/audience).
  // Named "Attendees" after Zoom Webinars' Attendees tab (kept apart from Panelists), so it is not confused with
  // the viewers' comments from every destination, which live in Chat > Stream chat (StreamYard "Comments", Restream "Chat").
  { id: 'audience', label: 'Attendees', Icon: Tv, runOnly: true },
  // The shared whiteboard's controls (components/studio/whiteboard); the board itself opens on the stage.
  { id: 'board', label: 'Whiteboard', Icon: PenLine, runOnly: true },
  // Search and highlight what is said while a take records (components/studio/liveTranscript); crew only.
  { id: 'transcript', label: 'Live transcript', Icon: FileText, runOnly: true },
  // Destinations, output and guests' connections (components/studio/health).
  { id: 'health', label: 'Stream health', Icon: Activity, runOnly: true },
];

const TAB_CLASS = 'relative flex w-14 flex-col items-center gap-1 rounded-[14px] py-2 transition-colors max-sm:h-11 max-sm:w-11 max-sm:shrink-0 max-sm:justify-center max-sm:rounded-full max-sm:py-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-black';
const tabTone = (on: boolean) => (on ? 'bg-black text-white' : 'text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black');

function RailTab({ tab, on, onClick }: { tab: Tab; on: boolean; onClick: () => void }) {
  const { Icon, label } = tab;
  return (
    <button type="button" role="tab" aria-selected={on} onClick={onClick} aria-label={label} className={`${TAB_CLASS} ${tabTone(on)}`}>
      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
      <span className="text-[11px] font-medium leading-none max-sm:hidden">{label}</span>
    </button>
  );
}

type Menu = ReturnType<typeof useMenu<HTMLButtonElement>>;

function MoreTab({ m, on }: { m: Menu; on: boolean }) {
  return (
    <button ref={m.button} type="button" role="tab" aria-selected={on} aria-haspopup="menu" aria-expanded={m.open}
      aria-label="More panels" onClick={() => m.setOpen((o) => !o)} className={`${TAB_CLASS} ${tabTone(on)}`}>
      <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
      <span className="text-[11px] font-medium leading-none max-sm:hidden">More</span>
    </button>
  );
}

/** Room kept between the menu and the window's edge. */
const EDGE_PX = 12;
/** Never smaller than this, however little room there is: it scrolls instead. */
const MIN_MENU_PX = 96;

/**
 * Where the More menu opens (Linear's and Discord's overflow menus): beside
 * the rail, level with the More tab and running down; when the list does not
 * fit below and there is more room above (a short window), it runs up from
 * More instead, but never past the top of the rail, so never under the top
 * bar. On phones it opens under the tab row. Its height is capped to the room
 * on its side and it scrolls inside when the list is longer, so every item
 * stays reachable at 1280x720 and on a phone in landscape.
 */
function useMenuPlacement(m: Menu): CSSProperties | undefined {
  const [style, setStyle] = useState<CSSProperties>();
  useLayoutEffect(() => {
    if (!m.open) return undefined;
    const place = () => {
      const btn = m.button.current;
      const rail = btn?.closest<HTMLElement>('[data-rail]');
      if (!btn || !rail) return;
      const phone = window.matchMedia('(max-width: 639px)').matches;
      const railBox = rail.getBoundingClientRect();
      if (phone) {
        setStyle({ top: railBox.height, bottom: 'auto', maxHeight: Math.max(MIN_MENU_PX, window.innerHeight - railBox.bottom - 8 - EDGE_PX) });
        return;
      }
      const btnBox = btn.getBoundingClientRect();
      const need = m.box.current?.scrollHeight ?? 0;
      const below = window.innerHeight - btnBox.top - EDGE_PX;
      const above = btnBox.bottom - railBox.top;
      if (need > below && above > below) setStyle({ top: 'auto', bottom: railBox.bottom - btnBox.bottom, maxHeight: Math.max(MIN_MENU_PX, above) });
      else setStyle({ top: btnBox.top - railBox.top, bottom: 'auto', maxHeight: Math.max(MIN_MENU_PX, below) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [m.open, m.button, m.box]);
  return style;
}

/** Rendered beside the tab list, not inside it: a tab list holds only tabs, and the phone row scrolls (it would clip the menu). */
function MoreMenu({ m, items, active, onToggle }: { m: Menu; items: ReadonlyArray<Tab>; active: StudioPanel | null; onToggle: (panel: StudioPanel) => void }) {
  const placed = useMenuPlacement(m);
  if (!m.open) return null;
  const pick = (id: StudioPanel) => { m.setOpen(false); onToggle(id); };
  return (
    <div ref={m.box} role="menu" aria-label="More panels" onKeyDown={m.onKeyDown} style={placed} data-testid="more-panels-menu"
      className={`absolute right-full top-0 z-30 mr-2 w-[200px] overflow-y-auto overscroll-contain max-sm:right-0 max-sm:top-full max-sm:mr-0 max-sm:mt-2 ${MENU}`}>
      {items.map(({ id, label, Icon }) => (
        <button key={id} type="button" role="menuitem" aria-current={active === id ? 'true' : undefined} onClick={() => pick(id)}
          className={`${MENU_ITEM} ${active === id ? 'font-semibold' : ''}`}>
          <Icon size={16} aria-hidden="true" /> {label}
        </button>
      ))}
    </div>
  );
}

/**
 * Phones: the open panel is a bottom sheet that starts just under this tab row
 * (Meet's mobile panels leave the tab row reachable), so another tab is one
 * tap away. The row's bottom edge goes to the CSS variable the sheet reads.
 */
function useRailEdge() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--studio-rail-bottom', `${Math.round(el.getBoundingClientRect().bottom + 8)}px`);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    ro.observe(el);
    return () => { ro.disconnect(); root.style.removeProperty('--studio-rail-bottom'); };
  }, []);
  return ref;
}

export function SidebarIconRail({ canRun, active, onToggle, showScenes = true }: SidebarIconRailProps) {
  const allowed = (t: Tab) => canRun || !t.runOnly;
  const tabs = TABS.filter((t) => allowed(t) && (showScenes || t.id !== 'stream'));
  const more = MORE.filter(allowed);
  const m = useMenu();
  const edge = useRailEdge();
  return (
    <div ref={edge} data-rail className="relative shrink-0 self-start max-sm:z-50 max-sm:order-first max-sm:max-w-full max-sm:self-end">
      <div
        role="tablist"
        aria-label="Studio panels"
        aria-orientation="vertical"
        className="flex w-16 flex-col items-center gap-1 rounded-[22px] border-2 border-black bg-white py-2 max-sm:w-auto max-sm:max-w-full max-sm:flex-row max-sm:overflow-x-auto max-sm:rounded-full max-sm:px-1 max-sm:py-1"
      >
        {tabs.map((t) => <RailTab key={t.id} tab={t} on={active === t.id} onClick={() => onToggle(t.id)} />)}
        {more.length > 0 && <MoreTab m={m} on={more.some((t) => t.id === active)} />}
      </div>
      <MoreMenu m={m} items={more} active={active} onToggle={onToggle} />
    </div>
  );
}
