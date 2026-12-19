'use client';

import { lookKey, useSessionPacks } from '@/lib/packs/useWorkspacePacks';
import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { FOCUS } from '@/components/tape/ui';
import { CountdownCard, LowerThirdCard, MomentCard, type BannerSources } from './ShowCards';
import { GoalCard, TickerCard } from './GoalTickerCards';
import type { StudioShow } from './useStudioShow';
import { useStageState } from '@/lib/studio/stageStore';
import { OverlayLinkPanel } from '@/components/tape/setups/OverlayLinkPanel';
import { GraphicsCard } from './GraphicsCard';
import { AlertsCard } from './AlertsCard';
import { LookCard } from './LookCard';
import { ProgramMonitor, type ProgramFeed } from './ProgramMonitor';
import { ShowSceneBar, type SceneBarControl } from './ShowSceneBar';
import type { Person } from './BannerLists';
import { showPresets } from '@/lib/packs/presets';
import type { ImportedPack } from '@/lib/packs/imported';

/**
 * The Show panel: run the show live, not just design it
 * (docs/research/STREAM_CONTROL_PANEL.md step 1 and section 5). References:
 * StreamYard's banner list (click a banner, it is on air), the Streamlabs
 * Controller (scenes first, under the thumb on a phone), vMix/OBS multiview
 * (Program always beside the controls) and their title hotkeys, Restream's
 * overlay toggles. Behavioural pattern kept: one press puts a value on air at
 * once, no "Send to air", and nothing here edits the saved scene.
 *
 * Order (owner audit 2026-12-04, research section 5): the on-air bar (scenes
 * and Clean feed, the panic switch), the program monitor, the graphics fired
 * most (lower third with a name banner per person, moment, ticker), Look,
 * then everything else folded. On a phone the on-air bar moves to the bottom
 * of the sheet. Hotkeys live in tooltips. Host and producers only.
 */

const PHONE = '(max-width: 639px)';
const subscribe = (cb: () => void) => { const m = window.matchMedia(PHONE); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
const usePhone = (): boolean => useSyncExternalStore(subscribe, () => window.matchMedia(PHONE).matches, () => false);

/** A folded group of cards (the rest of the panel), opened on demand. */
function Fold({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={title} className="rounded-[20px] border-[1.5px] border-black bg-white">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={`flex min-h-14 w-full items-center gap-3 rounded-[20px] px-4 text-left ${FOCUS}`}>
        <span className="min-w-0 flex-1">
          <span className="block font-tape-display text-[17px] font-medium">{title}</span>
          <span className="block truncate text-[12px] text-[#4A4E55]">{hint}</span>
        </span>
        <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="space-y-3 px-2 pb-2">{children}</div>}
    </section>
  );
}

/** The on-air setup's overlay link (OBS browser source); only its owner sees it (a producer gets nothing). */
function OverlayLinkCard() {
  const setupId = useStageState()?.scene?.setupId;
  return setupId ? <OverlayLinkPanel setupId={setupId} compact hideIfNotOwner /> : null;
}

/** Everyone on stage in seat order, by display name, for the one-press name banners. */
function peopleOf(feed: ProgramFeed | undefined): Person[] {
  if (!feed) return [];
  return feed.stageOrder.flatMap((id) => {
    if (id === feed.me.id) return feed.me.onStage ? [{ id, name: feed.me.name }] : [];
    const p = feed.onStage.get(id);
    return p ? [{ id, name: p.userName || 'Guest' }] : [];
  });
}

interface ShowPanelProps {
  isOpen: boolean;
  onClose: () => void;
  studio: StudioShow;
  /** The program as the stream draws it, for the monitor and the people on stage. */
  feed?: ProgramFeed;
  /** Scene switching from the on-air bar. */
  scenes?: SceneBarControl;
  notify?: (message: string) => void;
}

function Graphics({ studio, feed, banners, packs, tick }: { studio: StudioShow; feed?: ProgramFeed; banners?: BannerSources; packs: ImportedPack[]; tick: number }) {
  const { show, offset, run, busy } = studio;
  const live = useStageState()?.scene;
  // The on-air setup's show pack gives the cards its own words (lib/packs/presets.ts); a pack switch changes them for everyone.
  // A pack made in the theme builder or imported gives its presets too (`packs`, loaded once by ShowPanel).
  const presets = useMemo(() => showPresets(live?.scenes ?? [], live?.brand ?? null, packs), [live?.scenes, live?.brand, packs, tick]); // eslint-disable-line react-hooks/exhaustive-deps -- tick re-reads the pack registry
  return (
    <>
      {feed && <ProgramMonitor feed={feed} />}
      <LowerThirdCard show={show} offset={offset} run={run} busy={busy} presets={presets} banners={banners} />
      <MomentCard show={show} run={run} busy={busy} presets={presets} />
      <TickerCard show={show} run={run} busy={busy} presets={presets} />
    </>
  );
}

export function ShowPanel({ isOpen, onClose, studio, feed, scenes, notify }: ShowPanelProps) {
  const { show, run, busy } = studio;
  const clean = Boolean(show?.clean);
  const phone = usePhone();
  const stage = useStageState();
  const saved = stage?.scene?.banners;
  // The packs of the session's setup workspace (builder-made or imported), so a producer from another account
  // sees the host's presets and Look chips (lib/packs/useWorkspacePacks.ts useSessionPacks); loaded once here.
  const { packs, tick } = useSessionPacks(stage?.sessionId, lookKey(stage?.scene?.scenes ?? []));
  const people = useMemo(() => peopleOf(feed), [feed]);
  const banners = useMemo<BannerSources | undefined>(() => (scenes ? { sessionId: scenes.sessionId, people, saved: saved ?? [], notify: notify ?? (() => undefined) } : undefined), [scenes, people, saved, notify]);
  const bar = scenes ? <ShowSceneBar control={scenes} clean={clean} busy={busy} onClean={(on) => void run({ type: 'clean', on })} phone={phone} /> : null;
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" docked title="Show" footer={phone ? bar : undefined}>
      <div className="space-y-3 bg-[#F6F7F8] p-3 pb-6">
        {!phone && bar && <div className="sticky top-0 z-10 -mx-3 -mt-3 border-b-[1.5px] border-black bg-white p-3">{bar}</div>}
        <Graphics studio={studio} feed={feed} banners={banners} packs={packs} tick={tick} />
        {isOpen && <LookCard tick={tick} />}
        <Fold title="Countdown and goal" hint="Timer to the start, a follower or donation goal">
          <CountdownCard show={show} offset={studio.offset} run={run} busy={busy} />
          <GoalCard show={show} run={run} busy={busy} />
        </Fold>
        <Fold title="Alerts" hint={studio.alerts.line.paused ? 'Paused' : 'Test alerts, pause or skip the line'}>
          <AlertsCard alerts={studio.alerts} layers={studio.layers} />
        </Fold>
        <Fold title="Scene graphics" hint="Turn the on-air scene's own logo, text and overlays on or off">
          <GraphicsCard layers={studio.layers} show={show} run={run} busy={busy} />
        </Fold>
        {isOpen && (
          <Fold title="Settings" hint="Overlay link for OBS or Streamlabs">
            <OverlayLinkCard />
            <p className="px-2 text-[12px] text-[#4A4E55]">Only the setup&apos;s owner sees its overlay link.</p>
          </Fold>
        )}
        <p className="px-1 text-[12px] leading-relaxed text-[#4A4E55]">Changes here go on air at once. Only Look and saved banners change the saved setup; the rest never changes your saved scenes.</p>
      </div>
    </Sheet>
  );
}
