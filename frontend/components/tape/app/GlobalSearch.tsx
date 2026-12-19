'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { CommandK, type Command } from '../home/CommandK';
import { GoLiveSheet } from '../golive/GoLiveSheet';
import { useStudioActions } from '../home/actions';
import { useLibrary } from '../library/data';
import { tapeFontVars } from '../fonts';
import { settingsCommands } from '@/lib/settings/sections';
import { toolCommands } from '@/lib/tools/registry';

/**
 * The top bar's Search (⌘K) on every page that is not home: go anywhere, run
 * an action, or jump to a show or session (Raycast and Linear's command menu).
 * Different job from a page's own filter box, which narrows that page's list.
 * Home passes its own, richer list. Every tool is here ("Transcribe a
 * file", lib/tools/registry.ts); a page about one recording passes `extra`,
 * its context actions ("Make clips from Episode 12").
 */
const NO_EXTRA: Command[] = [];

export function useGlobalSearch(extra: Command[] = NO_EXTRA) {
  const [open, setOpen] = useState(false);
  const [goLive, setGoLive] = useState(false);
  const router = useRouter();
  const actions = useStudioActions();
  const { data } = useLibrary(open);


  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commands: Command[] = useMemo(() => [
    ...extra,
    { id: 'today', label: 'Today', href: '/dashboard', keywords: 'home' },
    { id: 'library', label: 'Library', href: '/dashboard/library', keywords: 'shows recordings sessions meeting notes' },
    { id: 'publish', label: 'Publish', href: '/dashboard/publish', keywords: 'posts schedule calendar publisher social' },
    { id: 'publish-comments', label: 'Comments', href: '/dashboard/publish?tab=comments', keywords: 'publish engager replies inbox' },
    { id: 'publish-results', label: 'Results', href: '/dashboard/publish?tab=results', keywords: 'publish analytics views stats' },
    { id: 'setups', label: 'Setups', href: '/dashboard/setups', keywords: 'scenes destinations stream' },
    { id: 'tools', label: 'Tools', href: '/dashboard/tools', keywords: 'transcribe clips captions subtitles clean audio chapters show notes translate' },
    ...toolCommands(),
    { id: 'bookings', label: 'Bookings', href: '/dashboard/schedule', keywords: 'schedule calendar upcoming' },
    { id: 'settings', label: 'Settings', href: '/dashboard/settings', keywords: 'account profile password audio video microphone camera shortcuts' },
    ...settingsCommands(),
    { id: 'help', label: 'Help & guides', href: '/help/connect', keywords: 'how to connect guide youtube twitch stream key' },
    { id: 'rec', label: 'Start a take', hint: 'R', run: () => void actions.record(), keywords: 'record new' },
    { id: 'invite', label: 'Copy a guest link', hint: 'I', run: () => void actions.invite(), keywords: 'invite guest join' },
    { id: 'live', label: 'Go live', hint: 'L', run: () => setGoLive(true), keywords: 'stream broadcast twitch youtube' },
    { id: 'book', label: 'Book a session', hint: 'B', href: '/dashboard/schedule?book=1', keywords: 'schedule calendar' },
    { id: 'new-setup', label: 'New setup', href: '/dashboard/setups', keywords: 'scenes template' },
    ...(data?.shows ?? []).map((s) => ({ id: `s-${s.id}`, label: s.name, hint: `${s.sessions} session${s.sessions === 1 ? '' : 's'}`, href: `/dashboard/library?show=${s.id}`, keywords: 'show' })),
    ...(data?.items ?? []).slice(0, 80).map((it) => ({ id: `i-${it.key}`, label: it.name, hint: new Date(it.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), href: `/dashboard/library/${it.key}`, keywords: `session ${it.showName} ${it.people.join(' ')}` })),
  ], [actions, data, router, extra]); // eslint-disable-line react-hooks/exhaustive-deps -- router only used through href

  // Portal: the top bar's backdrop blur would otherwise trap these overlays inside the bar.
  const ui = typeof document === 'undefined' ? null : createPortal(
    <div className={`${tapeFontVars} font-tape text-black antialiased`}>
      <CommandK open={open} onClose={() => setOpen(false)} commands={commands} />
      <GoLiveSheet open={goLive} onClose={() => setGoLive(false)} />
    </div>,
    document.body,
  );
  return { open: () => setOpen(true), ui };
}
