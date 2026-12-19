'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { RecapNotice } from './RecapNotice';
import { AccessBanner } from '../billing/AccessBanner';
import { useHome, type Booking, type Present } from './data';
import { Sheet, takeName } from './Sheet';
import { Console, Crew, NeedsYou, Shows } from './Side';
import { CommandK, ShortcutHelp, useStudioKeys, type Command } from './CommandK';
import { useStudioActions } from './actions';
import { useHomeMutations } from './mutations';
import { ReviewDrawer } from './ReviewDrawer';
import { GettingStarted, type StartHandlers } from '../onboarding/GettingStarted';
import { EmptyState } from '../states/EmptyState';
import { BTN_PRIMARY } from '../ui';
import { useOnboarding } from '@/lib/onboarding/useOnboarding';
import { showChecklist, type OnboardingState } from '@/lib/onboarding/checklist';
import { defaultsFor } from '@/lib/onboarding/defaults';
import { GoLiveSheet } from '../golive/GoLiveSheet';
import { LoadFailed } from '../states/LoadFailed';
import { SheetSkeleton } from '../states/Skeleton';
import { settingsCommands } from '@/lib/settings/sections';

/**
 * Signed-in home, "The Call Sheet". Synthesis of the research: users first
 * want to know their work is safe and who is ready (user research), the two
 * daily jobs are going on air and clearing what waits (product research), and
 * the page should read like a producer's sheet, not a dashboard of widgets
 * (design research). When something is live it takes the top of the page.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export function CallSheetHome() {
  const router = useRouter();
  const { user } = useUserProfile();
  const home = useHome();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [goLive, setGoLive] = useState(false);
  const [showFilter, setShowFilter] = useState<string | null>(null);
  const [review, setReview] = useState<{ takeId: string; title: string } | null>(null);
  const onReview = useCallback((takeId: string, title: string) => setReview({ takeId, title }), []);
  const go = useCallback((href: string) => router.push(href), [router]);
  const next = home.upcoming.find((b) => !b.started);
  const actions = useStudioActions(next, home.openLink);
  const m = useHomeMutations();
  const ob = useOnboarding();
  // A new account that has neither answered nor skipped the two start questions goes there first.
  useEffect(() => { if (ob.data?.ask) router.replace('/dashboard/start'); }, [ob.data?.ask, router]);
  const lead = defaultsFor(ob.data?.answers).home;
  const start: StartHandlers = { record: actions.record, invite: actions.invite, goLive: () => setGoLive(true), busy: actions.busy };
  const keys = useMemo(() => ({ record: actions.record, invite: actions.invite, goLive: () => setGoLive(true), go, openSearch: () => setOpen(true), openHelp: () => setHelp(true) }), [actions.record, actions.invite, go]);
  useStudioKeys(keys);

  const groups = showFilter ? home.groups.filter((g) => g.showId === showFilter) : home.groups;
  const upcoming = showFilter ? home.upcoming.filter((b) => b.showId === showFilter) : home.upcoming;
  const filterShows = Array.from(new Map(home.groups.map((g) => [g.showId, g.showName])).entries()).slice(0, 6);

  const commands: Command[] = [
    { id: 'rec', label: 'Start a take', hint: 'R', run: actions.record, keywords: 'record new' },
    { id: 'invite', label: 'Copy a guest link', hint: 'I', run: actions.invite, keywords: 'invite guest join' },
    { id: 'call', label: 'Start a call', run: () => void actions.meeting(false), keywords: 'call meeting plain talk no transcript' },
    { id: 'meeting', label: 'Start a meeting with notes', run: () => void actions.meeting(true), keywords: 'meeting team transcript notes assistant' },
    { id: 'live', label: 'Go live', hint: 'L', run: () => setGoLive(true), keywords: 'stream broadcast twitch youtube' },
    { id: 'book', label: 'Book a session', hint: 'B', href: '/dashboard/schedule?book=1', keywords: 'schedule calendar' },
    { id: 'library', label: 'Library', hint: 'G L', href: '/dashboard/library', keywords: 'shows recordings sessions meeting notes' },
    { id: 'publish', label: 'Publish', href: '/dashboard/publish', keywords: 'posts schedule calendar publisher social' },
    { id: 'publish-comments', label: 'Comments', href: '/dashboard/publish?tab=comments', keywords: 'publish engager replies inbox' },
    { id: 'publish-results', label: 'Results', href: '/dashboard/publish?tab=results', keywords: 'publish analytics views stats' },
    { id: 'help', label: 'Keyboard shortcuts', hint: '?', run: () => setHelp(true) },
    { id: 'settings', label: 'Settings', href: '/dashboard/settings', keywords: 'account profile password audio video microphone camera shortcuts sign out delete data' },
    ...settingsCommands(),
    { id: 'guides', label: 'Help & guides', href: '/help/connect', keywords: 'how to connect guide youtube twitch stream key' },
    ...home.shows.filter((s) => s.recordingCount > 0).map((s) => ({ id: s.id, label: s.name, hint: `${s.recordingCount} takes`, href: `/dashboard/library?show=${s.id}`, keywords: 'show' })),
    ...home.takes.slice(0, 60).map((t) => {
      const d = new Date(t.createdAt);
      return { id: `t-${t.id}`, label: `${takeName(t)} in ${t.showName}`, hint: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), href: `/dashboard/library?show=${t.showId}`, keywords: `take ${d.toLocaleDateString(undefined, { weekday: 'long', month: 'long' })}` };
    }),
  ];
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="today" onSearch={() => setOpen(true)} />

      <main className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
        {home.live.map((b) => <LiveNow key={b.id} b={b} people={home.present} me={user?.id} />)}
        <p className="text-[15px] text-[#6B6F76]">{today}</p>
        <h1 className="mt-1 font-tape-display text-[clamp(2.2rem,4.4vw,3.6rem)] font-medium leading-[1] tracking-[-0.03em]">Today in your studio</h1>
        {!home.loading && home.shows.length > 0 && <Summary safe={home.safeToday} waiting={home.waiting} uploads={home.uploads} next={next?.at} />}
        {/* The trial's days left, or the read-only line (Loom's trial bar: components/tape/billing/AccessBanner.tsx). */}
        <div className="mt-8 space-y-3"><AccessBanner includeTrial /><RecapNotice /></div>
        <div className="mt-2 grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-14">
          {home.showsQ.error && !home.showsQ.data ? <LoadFailed error={home.showsQ.error} what="your takes and shows" onRetry={home.showsQ.retry} /> : home.loading ? <SheetSkeleton label="Loading your studio" /> : home.takes.length === 0 ? (
            <div className="space-y-10">
              <FirstSteps onboarding={ob.data} loading={ob.loading} name={user?.name} on={start} />
              {upcoming.length > 0 && <Sheet upcoming={upcoming} groups={[]} inFlight={home.inFlight} momentsByTake={home.momentsByTake} onReview={onReview} renames={{ show: m.renameShow, take: m.renameTake }} />}
            </div>
          ) : (
            <div className="space-y-10">
              {showChecklist(ob.data) && ob.data && <GettingStarted state={ob.data} name={user?.name} on={start} />}
              <div>
              {filterShows.length > 1 && (
                <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by show">
                  {[[null, 'All shows'] as const, ...filterShows].map(([id, name]) => (
                    <button key={id ?? 'all'} type="button" aria-pressed={showFilter === id} onClick={() => setShowFilter(id)} className={`max-w-[220px] truncate rounded-full border-[1.5px] px-3.5 py-1.5 text-[14px] font-medium ${showFilter === id ? 'border-black bg-black text-white' : 'border-black bg-white hover:bg-[#F6F7F8]'} ${FOCUS}`}>{name}</button>
                  ))}
                </div>
              )}
              <Sheet upcoming={upcoming} groups={groups} inFlight={showFilter ? home.inFlight.filter((f) => f.projectId === showFilter) : home.inFlight} momentsByTake={home.momentsByTake} onReview={onReview} renames={{ show: m.renameShow, take: m.renameTake }} />
              </div>
            </div>
          )}
          <aside className="order-first space-y-8 lg:order-none lg:sticky lg:top-24 lg:self-start">
            <Console onRecord={actions.record} onInvite={actions.invite} onGoLive={() => setGoLive(true)} onMeeting={actions.meeting} busy={actions.busy} show={lead} />
            {/* Before the first take there is nothing to need you and no shows to list. */}
            {(home.takes.length > 0 || home.needs.length > 0) && <NeedsYou needs={home.needs} onReview={onReview} />}
            {lead.crew && <div className="hidden lg:block"><Crew name={user?.name} picture={user?.picture} present={home.present} /></div>}
            {home.takes.length > 0 && <div className="hidden lg:block"><Shows shows={home.shows} onCleanup={m.deleteShows} /></div>}
          </aside>
        </div>
      </main>
      <CommandK open={open} onClose={() => setOpen(false)} commands={commands} />
      <GoLiveSheet open={goLive} onClose={() => setGoLive(false)} />
      <ShortcutHelp open={help} onClose={() => setHelp(false)} />
      <ReviewDrawer takeId={review?.takeId ?? null} title={review?.title ?? ''} onClose={() => setReview(null)} onDone={() => undefined} />
    </div>
  );
}

/**
 * Before the first take: the Getting started list, or once it is hidden,
 * one calm line with one action.
 */
function FirstSteps({ onboarding, loading, name, on }: { onboarding?: OnboardingState; loading: boolean; name?: string; on: StartHandlers }) {
  if (!onboarding && loading) return <SheetSkeleton label="Loading your studio" />;
  if (onboarding && showChecklist(onboarding)) return <GettingStarted state={onboarding} name={name} on={on} />;
  return (
    <EmptyState title="Nothing recorded yet." body="Record a 30 second test. The green room checks your camera and mic first."
      action={<button type="button" onClick={on.record} disabled={on.busy === 'record'} className={BTN_PRIMARY}>Record a test</button>} />
  );
}

/** One sentence that states the studio at a glance, so nobody has to read the whole sheet to know it's fine. */
/** `uploads`: unfinished and paused uploads, from the Needs you list (lib/recording/takeUploadView.ts uploadsSummary). */
function Summary({ safe, waiting, uploads, next }: { safe: number; waiting: number; uploads: string | null; next?: number }) {
  const bits = [
    safe ? `${safe} take${safe === 1 ? '' : 's'} safe today` : 'No takes yet today',
    ...(uploads ? [uploads] : []),
    waiting ? `${waiting} moment${waiting === 1 ? '' : 's'} waiting for you` : uploads ? null : 'nothing waiting for you',
    next ? `next session at ${new Date(next).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : 'nothing booked',
  ];
  return <p className="mt-3 text-[18px] text-[#4A4E55]">{bits.filter(Boolean).join(', ')}.</p>;
}

/** A session in progress takes the top of the page. Black, not red, and "in the studio", not "on air": joining is not recording or streaming. */
/**
 * Someone is in one of your sessions right now. Drawn like the rest of the
 * page (the landing's featured card: lime, 2px black border, hard black
 * shadow), not as a dark studio slab. Names who is there, and the button
 * says Join unless you are already one of them.
 */
function LiveNow({ b, people, me }: { b: Booking; people: Present[]; me?: string }) {
  const here = people.filter((p) => p.sessionId === b.id);
  const youAreIn = Boolean(me && here.some((p) => p.userId === me));
  const names = here.map((p) => p.name);
  const who = names.length === 0 ? 'Someone is in' : names.length <= 2 ? `${names.join(' and ')} ${names.length === 1 ? 'is' : 'are'} in` : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more are in`;
  return (
    <Link href={`/studio/${b.id}`} className={`mb-10 flex flex-wrap items-center gap-4 rounded-[24px] border-2 border-black bg-[#C7F000] p-5 text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[3px] active:shadow-[0_1px_0_0_#000] sm:p-6 ${FOCUS}`}>
      <span className="relative flex h-3.5 w-3.5 shrink-0" aria-hidden="true"><span className="absolute inset-0 animate-ping rounded-full bg-black opacity-40 motion-reduce:animate-none" /><span className="relative h-3.5 w-3.5 rounded-full bg-black" /></span>
      <span className="min-w-0 flex-1">
        <span className="block font-tape-display text-[24px] font-medium leading-tight tracking-[-0.02em] [text-wrap:balance] sm:truncate sm:text-[28px]">{b.name}</span>
        <span className="mt-0.5 block text-[15px] text-black/75">{who} the studio now</span>
      </span>
      <span className="rounded-full bg-black px-5 py-2.5 text-[15px] font-medium text-white">{youAreIn ? 'Rejoin' : 'Join'}</span>
    </Link>
  );
}
