'use client';

import { ChevronLeft, ChevronRight, LayoutGrid, UserSquare } from 'lucide-react';
import { gridShape } from '@/lib/meeting/large/gallery';
import { FOCUS } from '@/components/tape/ui';
import { MeetingTile } from './MeetingTile';
import type { MeetingMedia } from './useMeetingMedia';

/**
 * The large meeting's video area, Zoom's two views:
 * - Gallery: one page of tiles (25 on a desktop, fewer on phones) with page
 *   arrows at the sides and "2 / 7" between them. Only this page is received.
 * - Speaker: the featured person (pinned, spotlit, else whoever talks) big,
 *   a strip of the latest speakers. A presented screen takes the big spot.
 * The switch is one segmented control in the corner, never a menu.
 */

export interface Person { id: string; name: string; stream: MediaStream | null; photo?: string | null; cameraOn: boolean; micOn: boolean }

interface Props {
  media: MeetingMedia;
  /** In a breakout room the count says "in this room". */
  inRoom?: boolean;
  person: (id: string) => Person | null;
  me: string;
  handOf: (id: string) => number | null;
  screenStream: MediaStream | null;
  screenName: string;
  noteOf?: (id: string) => string | null;
}

function Tile({ id, p, size }: { id: string; p: Props; size: 'stage' | 'grid' | 'strip' }) {
  const who = p.person(id);
  if (!who) return null;
  const m = p.media;
  return (
    <MeetingTile id={id} name={who.name} stream={who.stream} photo={who.photo} cameraOn={who.cameraOn} micOn={who.micOn}
      speaking={m.speaking.includes(id)} hand={p.handOf(id)} me={id === p.me} pinned={m.pinned === id}
      onPin={(x) => m.setPinned(m.pinned === x ? null : x)} size={size} note={p.noteOf?.(id) ?? null} />
  );
}

function ViewSwitch({ media }: { media: MeetingMedia }) {
  const opt = (v: 'gallery' | 'speaker', label: string, Icon: typeof LayoutGrid) => (
    <button type="button" aria-pressed={media.chosenView === v} onClick={() => media.setView(v)} disabled={Boolean(media.screen)}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-medium ${media.chosenView === v ? 'bg-black text-white' : 'text-black hover:bg-black/5'} disabled:opacity-50 ${FOCUS}`}>
      <Icon size={14} aria-hidden /> {label}
    </button>
  );
  return (
    <div role="group" aria-label="Layout" className="inline-flex rounded-full border-[1.5px] border-black bg-white p-0.5">
      {opt('gallery', 'Gallery', LayoutGrid)}
      {opt('speaker', 'Speaker', UserSquare)}
    </div>
  );
}

function Pager({ media }: { media: MeetingMedia }) {
  if (media.pages <= 1) return null;
  const btn = 'grid h-10 w-10 place-items-center rounded-full border-2 border-black bg-white text-black shadow-[0_3px_0_0_#000] disabled:opacity-40 disabled:shadow-none';
  return (
    <div className="flex items-center gap-2">
      <button type="button" className={`${btn} ${FOCUS}`} aria-label="Previous page" disabled={media.page === 0} onClick={() => media.setPage(media.page - 1)}><ChevronLeft size={18} aria-hidden /></button>
      <span className="min-w-[3.5rem] text-center text-[13px] font-semibold tabular-nums" data-testid="gallery-page" aria-live="polite">{media.page + 1} / {media.pages}</span>
      <button type="button" className={`${btn} ${FOCUS}`} aria-label="Next page" disabled={media.page >= media.pages - 1} onClick={() => media.setPage(media.page + 1)}><ChevronRight size={18} aria-hidden /></button>
    </div>
  );
}

function Gallery(p: Props) {
  const ids = p.media.pageIds;
  const portrait = typeof window !== 'undefined' && window.innerHeight > window.innerWidth;
  const { cols, rows } = gridShape(ids.length, portrait);
  return (
    <div className="grid min-h-0 flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
      {ids.map((id) => <div key={id} className="min-h-0 min-w-0"><Tile id={id} p={p} size="grid" /></div>)}
    </div>
  );
}

function Speaker(p: Props) {
  const m = p.media;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row">
      <div className="relative min-h-0 flex-1">
        {m.screen && p.screenStream ? (
          <div className="relative h-full w-full overflow-hidden rounded-[14px] border-2 border-black bg-[#16181C]" data-testid="meeting-screen">
            <ScreenVideo stream={p.screenStream} />
            <span className="absolute bottom-2 left-2 rounded-full bg-white px-2 py-0.5 text-[12px] font-medium text-black">{p.screenName} is presenting</span>
          </div>
        ) : <Tile id={m.featured} p={p} size="stage" />}
      </div>
      {m.strip.length > 0 && (
        <div className="grid h-24 shrink-0 auto-cols-[minmax(8rem,1fr)] grid-flow-col gap-2 lg:h-auto lg:w-56 lg:auto-rows-[minmax(6rem,8.5rem)] lg:grid-flow-row lg:grid-cols-1 lg:overflow-y-auto">
          {m.strip.map((id) => <div key={id} className="min-h-0 min-w-0"><Tile id={id} p={p} size="strip" /></div>)}
        </div>
      )}
    </div>
  );
}

function ScreenVideo({ stream }: { stream: MediaStream }) {
  return <video autoPlay playsInline muted className="h-full w-full object-contain" ref={(el) => { if (el && el.srcObject !== stream) { el.srcObject = stream; el.play().catch(() => undefined); } }} />;
}

export function MeetingGallery(p: Props) {
  const m = p.media;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="meeting-gallery" data-view={m.view} data-page={m.page + 1} data-pages={m.pages}
      data-per-page={m.perPage} data-sub-video={m.stats.video} data-sub-audio={m.stats.audio} data-publishers={m.stats.publishers}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ViewSwitch media={m} />
        <span className="text-[13px] text-[#4A4E55]" data-testid="meeting-count">{m.total} in {p.inRoom ? 'this room' : 'the meeting'}</span>
        {m.view === 'gallery' ? <Pager media={m} /> : <span className="hidden sm:block" aria-hidden />}
      </div>
      {m.view === 'gallery' ? <Gallery {...p} /> : <Speaker {...p} />}
    </div>
  );
}
