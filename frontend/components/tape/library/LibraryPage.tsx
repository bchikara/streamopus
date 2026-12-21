'use client';

import { ShowBookends } from './ShowBookends';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BTN_PRIMARY, BTN_SECONDARY, SEGMENT, SEGMENTED } from '../ui';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, AudioLines, Check, LayoutGrid, List, Loader2, PauseCircle, PenLine, Search, Upload } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { SafetyNote } from './SafetyNote';
import { PrepBadge } from './PrepNote';
import { frameUrl, length, useLibrary, when, type LibraryItem } from './data';
import { AddRecordings } from './AddRecordings';
import { EmptyState } from '../states/EmptyState';
import { useStudioActions } from '../home/actions';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { StaleNote } from '../states/DataView';
import { EditsView } from './EditsView';
import { AssetsView } from './assets/AssetsView';
import { PodcastsView } from '../podcasts/PodcastsView';
import { MeetingsView } from './meetings/MeetingsView';
import { AvatarsView } from '../avatars/AvatarsView';
import { TrashView, TrashedNotice } from './TrashView';
import { useMeetings } from './meetings/data';
import { uploadQueue } from '@/lib/upload/uploadQueue';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { libraryToPublish } from '@/lib/nav/oldRoutes';
import { groupUploadLine, safetyLine } from '@/lib/recording/takeUploadView';
import { QuickActions } from '../tools/QuickActions';
import { DropFile } from '../tools/DropFile';
import { ShareShowButton } from '../access/ShareShow';
import { OtherShow, SharedWithYou } from '../access/SharedShows';

/**
 * The library: everything you've recorded, one line per session. Built like a
 * tool's browser (Final Cut's library, Ableton's browser, Figma's recents),
 * not a dashboard: shows on the left, a dense list you can search and walk
 * with the keyboard, list or grid (Figma users asked for list view back).
 * Research: docs/APP_STRUCTURE_RESEARCH.md.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const VIEW_KEY = 'cue:library-view';

function Frame({ item, className }: { item: LibraryItem; className: string }) {
  const take = item.takes.find((t) => t.poster);
  // Sound and no picture: say so, instead of a blank frame that reads as a failed thumbnail.
  const audio = !take && item.takes.length > 0 && item.takes.every((t) => t.audioOnly);
  return (
    <span className={`relative block overflow-hidden rounded-[12px] bg-[#2B2E33] ${className}`}>
      {take?.poster && <Image src={frameUrl(take.poster)} alt="" fill sizes="240px" unoptimized className="object-cover" />}
      {audio && <span className="absolute inset-0 grid place-items-center text-[#C7F000]" role="img" aria-label="Audio only"><AudioLines size={28} aria-hidden /></span>}
      {/* Only a whiteboard: a white page with a pen, the way Zoom and FigJam show a board in a file list. */}
      {!take && item.board ? <span className="absolute inset-0 grid place-items-center bg-white text-black" role="img" aria-label="Whiteboard"><PenLine size={26} aria-hidden /></span> : null}
      {item.takes.length > 1 && <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white">{item.takes.length} takes</span>}
    </span>
  );
}

/** Whether every file is safe; a session with only a whiteboard says that instead of "Nothing recorded". */
function ItemNote({ item }: { item: LibraryItem }) {
  if (!item.takes.length && item.board) return <span className="text-[#4A4E55]">Whiteboard · {item.board} {item.board === 1 ? 'page' : 'pages'}</span>;
  // An unfinished upload says where it stands (same words as Today); its actions are on the session page.
  const upload = groupUploadLine(item.takes.map((t) => t.upload?.state));
  if (upload) {
    const icon = upload.spinner ? <Loader2 size={15} className="animate-spin" aria-hidden /> : upload.tone === 'failed' ? <AlertTriangle size={15} aria-hidden /> : <PauseCircle size={15} aria-hidden />;
    return <span className={`flex items-center gap-1.5 ${upload.tone === 'failed' ? 'font-medium' : 'text-[#4A4E55]'}`} data-upload-line>{icon} {upload.text}</span>;
  }
  // A take finished without a device that left early: the gap first, else the backup line.
  const safety = item.takes.map((t) => t.safety).filter((s) => s).sort((a, b) => (a!.kind === 'missing' ? -1 : b!.kind === 'missing' ? 1 : 0))[0];
  if (safety) {
    const s = safetyLine(safety);
    return <span className="flex items-center gap-1.5 font-medium" data-safety-line>{s.tone === 'failed' ? <AlertTriangle size={15} aria-hidden /> : <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#C7F000]"><Check size={11} strokeWidth={3} aria-hidden /></span>} {s.text}</span>;
  }
  return <SafetyNote tracks={item.tracks} ready={item.tracksReady} failed={item.tracksFailed} />;
}

/** Show, people, when; the show is left out when it is named like the row's title (a one-take show), so the line never repeats the title. */
function Meta({ item }: { item: LibraryItem }) {
  const parts = [item.showName.trim() === item.name.trim() ? '' : item.showName, item.people.join(', '), when(item.at)].filter(Boolean);
  return <span className="block truncate text-[14px] text-[#6B6F76]">{parts.join(' · ')}</span>;
}

/** Results that came by themselves (automatic transcript and clips): said on the row, where people land. */
function Ready({ item }: { item: LibraryItem }) {
  if (item.clipsWaiting > 0) return <span className="rounded-full bg-[#C7F000] px-2.5 py-0.5 text-[13px] font-medium">{item.clipsWaiting} clip{item.clipsWaiting === 1 ? '' : 's'} ready</span>;
  if (item.takes.some((t) => t.transcript === 'ready')) return <span className="rounded-full bg-[#F6F7F8] px-2.5 py-0.5 text-[13px] font-medium text-[#4A4E55]">Transcript ready</span>;
  return null;
}

/** The row's tools (components/tape/tools/QuickActions.tsx) on its latest take; beside the link, never inside it. */
function RowTools({ item, className = 'absolute right-2 top-2 sm:top-1/2 sm:-mt-[18px]' }: { item: LibraryItem; className?: string }) {
  const take = item.takes[item.takes.length - 1];
  if (!take) return null;
  return <div className={className}><QuickActions icon recording={{ key: item.key, id: take.id, name: item.name }} /></div>;
}

function Row({ item, selected }: { item: LibraryItem; selected: boolean }) {
  return (
    <li className="relative">
      <Link href={`/dashboard/library/${item.key}`} data-selected={selected || undefined} className={`grid grid-cols-[112px_minmax(0,1fr)] items-center gap-4 rounded-[16px] p-2 pr-12 transition-colors sm:pr-14 hover:bg-[#F5F6F7] data-[selected]:bg-[#F5F6F7] sm:grid-cols-[112px_minmax(0,1fr)_auto] ${FOCUS}`}>
        <Frame item={item} className="aspect-video w-[112px]" />
        <span className="min-w-0">
          <span className="block truncate text-[17px] font-medium">{item.name}</span>
          <Meta item={item} />
        </span>
        <span className="col-span-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[14px] sm:col-span-1 sm:justify-end">
          {item.takes.length > 0 && <span className="tabular-nums text-[#4A4E55]">{length(item.durationSec)}</span>}
          <ItemNote item={item} />
          <PrepBadge takes={item.takes} />
          <Ready item={item} />
        </span>
      </Link>
      <RowTools item={item} />
    </li>
  );
}

function Card({ item, selected }: { item: LibraryItem; selected: boolean }) {
  return (
    <li className="relative">
      <Link href={`/dashboard/library/${item.key}`} data-selected={selected || undefined} className={`block rounded-[18px] p-2 transition-colors hover:bg-[#F5F6F7] data-[selected]:bg-[#F5F6F7] ${FOCUS}`}>
        <Frame item={item} className="aspect-video w-full" />
        <span className="mt-2 block truncate px-1 text-[16px] font-medium">{item.name}</span>
        <span className="block px-1"><Meta item={item} /></span>
        <span className="mt-1 flex items-center gap-3 px-1 text-[13px]"><ItemNote item={item} /><PrepBadge takes={item.takes} /><Ready item={item} /></span>
      </Link>
      <RowTools item={item} className="absolute right-4 top-4" />
    </li>
  );
}

function useListKeys(items: LibraryItem[], searchRef: React.RefObject<HTMLInputElement | null>, enabled = true) {
  const router = useRouter();
  const [index, setIndex] = useState(-1);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (e.key === '/' && !typing) { e.preventDefault(); searchRef.current?.focus(); return; }
      if (typing && e.key !== 'Escape') return;
      if (e.key === 'Escape') { (e.target as HTMLElement).blur?.(); return; }
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(items.length - 1, i + 1)); }
      if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(0, i - 1)); }
      if (e.key === 'Enter' && items[index]) router.push(`/dashboard/library/${items[index].key}`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items, index, router, searchRef, enabled]);
  return index;
}

// One Library, material only (owner, 2026-12-01): sessions, every edit with tab=edits, the asset library with
// tab=assets, AI avatar videos with tab=avatar (creator-stack), meeting notes with tab=meetings (shown only once the account has a meeting), and hosted podcasts
// (tab=podcasts) past a divider. Posts, Comments and Results moved to their own place, Publish
// (components/tape/publish/PublishPage.tsx); their old tab addresses redirect there (lib/nav/oldRoutes.ts).
// Trash (tab=trash) is last, like Drive's: deleted takes, edits and episodes wait there 30 days (TrashView.tsx).
type LibraryTab = 'sessions' | 'edits' | 'assets' | 'avatar' | 'podcasts' | 'meetings' | 'trash';
const TAB_LABEL: Record<LibraryTab, string> = { sessions: 'Sessions', edits: 'Edits', assets: 'Assets', avatar: 'Avatar', podcasts: 'Podcasts', meetings: 'Meeting notes', trash: 'Trash' };

export function LibraryPage() {
  const params = useSearchParams();
  const { data, failed, reload, q: libQ } = useLibrary();
  // `?add=1` opens Add recordings (old show-page upload links land here: lib/nav/oldRoutes.ts).
  const [adding, setAdding] = useState(params.get('add') === '1');
  const [show, setShow] = useState<string | null>(params.get('show'));
  const [q, setQ] = useState('');
  const [view, setView] = useState<'list' | 'grid'>('list');
  const searchRef = useRef<HTMLInputElement>(null);
  // A file finished in the upload tray (also one resumed after a reload): show it.
  useEffect(() => uploadQueue.onFinished(() => reload()), [reload]);
  useEffect(() => { try { if (localStorage.getItem(VIEW_KEY) === 'grid') setView('grid'); } catch { /* default list */ } }, []);
  const pickView = (v: 'list' | 'grid') => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* not remembered */ } };

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.items ?? []).filter((i) => (!show || i.showId === show) && (!needle || `${i.name} ${i.showName} ${i.people.join(' ')}`.toLowerCase().includes(needle)));
  }, [data, show, q]);
  const shows = (data?.shows ?? []).filter((s) => s.sessions > 0);
  // A show picked by id that is not one of yours: shared with you as a guest, or Request access (components/tape/access/).
  const mine = !show || (data?.shows ?? []).some((s) => s.id === show);
  // The views are tabs of one Library, not their own pages (see EditsView for why).
  const router = useRouter();
  const pathname = usePathname();
  const asked = params.get('tab');
  const tab: LibraryTab = asked === 'edits' || asked === 'assets' || asked === 'avatar' || asked === 'podcasts' || asked === 'meetings' || asked === 'trash' ? asked : 'sessions';
  // Old Posts / Comments / Results links (emails, notifications, bookmarks) land on the same tab in Publish.
  const moved = libraryToPublish({ tab: asked ?? undefined, c: params.get('c') ?? undefined }, typeof window === 'undefined' ? '' : window.location.hash);
  useEffect(() => { if (moved) router.replace(moved); }, [moved, router]);
  const pickTab = (t: LibraryTab) => router.replace(t === 'sessions' ? pathname : `${pathname}?tab=${t}`, { scroll: false });
  const selected = useListKeys(items, searchRef, tab === 'sessions');
  // Takes a session page just moved to the Trash (SessionActions.tsx): the notice offers Undo.
  const trashed = useMemo(() => (params.get('trashed') ?? '').split(',').filter((x) => /^[a-f0-9]{24}$/.test(x)).slice(0, 50), [params]);
  const meetings = useMeetings();
  const material: LibraryTab[] = (meetings.data?.length ?? 0) > 0 || tab === 'meetings' ? ['sessions', 'edits', 'assets', 'avatar', 'meetings'] : ['sessions', 'edits', 'assets', 'avatar'];
  // At phone width the tabs scroll sideways; keep the open one in view (Meeting notes sits past the edge at 390 px).
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { tabsRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [tab, material.length]);
  const tabButton = (t: LibraryTab) => (
    <button key={t} type="button" role="radio" aria-checked={tab === t} data-testid={`library-tab-${t}`} onClick={() => pickTab(t)} className={`shrink-0 ${SEGMENT}`}>{TAB_LABEL[t]}</button>
  );

  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      {/* The bar's Search (⌘K) searches everything; the box below filters this list (/ jumps to it). */}
      <AppBar current="library" />
      <main className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-tape-display text-[clamp(2.2rem,4.4vw,3.6rem)] font-medium leading-[1] tracking-[-0.03em]">Library</h1>
            {tab === 'trash'
              ? <p className="mt-2 text-[16px] text-[#4A4E55]">Deleted work waits here for 30 days.</p>
              : tab === 'meetings'
              ? <p className="mt-2 text-[16px] text-[#4A4E55]">Meeting notes and transcripts. Video is kept only when the host records a meeting.</p>
              : tab === 'avatar'
              ? <p className="mt-2 text-[16px] text-[#4A4E55]">Make a video from text with your AI avatar. Every one is marked AI-generated.</p>
              : tab === 'assets'
              ? <p className="mt-2 text-[16px] text-[#4A4E55]">Pictures, logos, videos and sounds to reuse anywhere.</p>
              : tab === 'edits'
              ? <p className="mt-2 text-[16px] text-[#4A4E55]">Every edit you have made, across all your shows.</p>
              : tab === 'podcasts' ? <p className="mt-2 text-[16px] text-[#4A4E55]">Your podcast feeds and their episodes.</p>
              // While loading, a bar of the line's height keeps the tabs where they will stay (no 30 px drop when the count lands).
              : data ? <p className="mt-2 text-[16px] text-[#4A4E55]">{data.items.length} session{data.items.length === 1 ? '' : 's'} across {shows.length} show{shows.length === 1 ? '' : 's'}.</p>
              : <p aria-hidden className="mt-2 text-[16px]"><span className="inline-block h-[1em] w-[220px] max-w-full animate-pulse rounded bg-[#F1F2F4] align-middle" /></p>}
          </div>
          <div ref={tabsRef} role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="Show in the library" className={`max-w-full shrink-0 overflow-x-auto ${SEGMENTED}`}>
            {material.map(tabButton)}
            {/* Podcasts are hosted feeds, not raw material: last, past a divider. */}
            <span aria-hidden className="mx-1 my-1.5 w-px shrink-0 bg-[#C9CDD2]" />
            {tabButton('podcasts')}
            {tabButton('trash')}
          </div>
          {tab === 'sessions' && <div className="flex w-full items-center gap-2 sm:w-auto">
            <label className="flex min-w-0 flex-1 items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[15px] focus-within:shadow-[0_0_0_3px_#C7F000] focus-within:outline focus-within:outline-2 focus-within:outline-offset-[3px] focus-within:outline-black">
              <Search size={16} className="text-[#6B6F76]" aria-hidden />
              <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sessions, shows, people" aria-label="Search the library" className="w-full min-w-0 bg-transparent outline-none sm:w-[220px] placeholder:text-[#6B6F76]" />
              <kbd aria-hidden className="hidden rounded-md border border-[#C9CDD2] px-1.5 text-[12px] font-medium text-[#6B6F76] sm:inline">/</kbd>
            </label>
            <button type="button" onClick={() => setAdding(true)} disabled={!data} aria-label="Add recordings" className={`shrink-0 ${BTN_SECONDARY}`}><Upload size={15} aria-hidden /> <span className="hidden sm:inline">Add recordings</span></button>
            <div role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="View" className="flex shrink-0 rounded-full border-[1.5px] border-black bg-white p-1">
              {(['list', 'grid'] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={view === v} aria-label={v === 'list' ? 'List view' : 'Grid view'} onClick={() => pickView(v)} className={`grid h-8 w-8 place-items-center rounded-full ${view === v ? 'bg-black text-white' : 'text-[#6B6F76] hover:text-black'} ${FOCUS}`}>
                  {v === 'list' ? <List size={16} /> : <LayoutGrid size={16} />}
                </button>
              ))}
            </div>
          </div>}
        </div>

        {moved ? <div className="mt-10"><RowsSkeleton label="Opening Publish" rows={4} /></div> : tab === 'trash' ? <TrashView /> : tab === 'avatar' ? <AvatarsView /> : tab === 'meetings' ? <MeetingsView /> : tab === 'assets' ? <AssetsView /> : tab === 'podcasts' ? <PodcastsView /> : tab === 'edits' ? <EditsView onSessions={() => pickTab('sessions')} /> : <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12">
          <nav aria-label="Shows" className="lg:sticky lg:top-24 lg:self-start">
            <p className="mb-2 text-[13px] font-medium text-[#6B6F76]">Shows</p>
            <ul className="flex gap-1 overflow-x-auto lg:flex-col">
              {[{ id: null, name: 'All sessions', sessions: data?.items.length ?? 0 }, ...shows].map((s) => (
                <li key={s.id ?? 'all'}>
                  <button type="button" aria-pressed={show === s.id} onClick={() => setShow(s.id)} className={`flex w-full items-center justify-between gap-3 whitespace-nowrap rounded-[10px] px-3 py-2 text-left text-[15px] ${show === s.id ? 'bg-black text-white' : 'hover:bg-[#F5F6F7]'} ${FOCUS}`}>
                    <span className="truncate">{s.name}</span><span className={`tabular-nums text-[13px] ${show === s.id ? 'text-white/70' : 'text-[#6B6F76]'}`}>{data ? s.sessions : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
            <SharedWithYou selected={show} onPick={setShow} />
          </nav>

          <section aria-label="Sessions">
            {/* The picked show's intro and outro (ShowBookends.tsx), used on its exports and episodes. */}
            {show && data && mine && <div className="mb-3 flex justify-end"><ShareShowButton projectId={show} name={data.shows.find((x) => x.id === show)?.name ?? 'this show'} /></div>}
            {show && data && mine && <ShowBookends key={show} showId={show} showName={data.shows.find((x) => x.id === show)?.name ?? 'this show'} items={data.items} />}
            {trashed.length > 0 && <TrashedNotice ids={trashed} onUndone={reload} onOpenTrash={() => pickTab('trash')} />}
            {data && libQ.error && libQ.error.kind !== 'offline' && <StaleNote what="your library" onRetry={reload} busy={libQ.busy} />}
            {data && data.items.length > 0 && <div className="mb-4"><DropFile compact /></div>}
            {show && data && !mine ? <OtherShow key={show} showId={show} render={(its) => <ul className="-mx-2 space-y-1">{its.map((i) => <Row key={i.key} item={i} selected={false} />)}</ul>} />
              : failed && libQ.error ? <LoadFailed error={libQ.error} what="your library" onRetry={reload} />
              : !data ? <RowsSkeleton label="Loading your library" rows={6} />
                : items.length === 0 ? (
                  data.items.length === 0
                    ? <NoTakes />
                    : <EmptyState title="Nothing matches that." body="Try another word, or pick All sessions." />
                ) : view === 'list'
                  ? <ul className="-mx-2 space-y-1">{items.map((i, n) => <Row key={i.key} item={i} selected={n === selected} />)}</ul>
                  : <ul className="-mx-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{items.map((i, n) => <Card key={i.key} item={i} selected={n === selected} />)}</ul>}
          </section>
        </div>}
      </main>
      {adding && data && <AddRecordings shows={data.shows} defaultShow={show} onClose={() => setAdding(false)} onDone={reload} />}
    </div>
  );
}

/**
 * No takes at all: one action, the same one-click first take as home (straight into the green room's camera and mic
 * check), and Drop a file for someone who already has a recording (NN/g: an empty state is where a feature is found).
 */
function NoTakes() {
  const { record, busy } = useStudioActions();
  return (
    <div className="space-y-4">
      <EmptyState title="Nothing recorded yet." body="Your sessions land here, every track kept safe, with a transcript and clips made for you. Record your first take." action={<button type="button" onClick={() => void record()} disabled={busy === 'record'} className={BTN_PRIMARY}>Start recording</button>} />
      <DropFile compact />
    </div>
  );
}
