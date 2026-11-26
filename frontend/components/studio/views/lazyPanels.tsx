'use client';

import { useEffect, useState, type ComponentType } from 'react';
import dynamic from 'next/dynamic';

/**
 * The control room's dialogs and side panels that do nothing until opened
 * (whiteboard, show, polls and Q&A, settings, invite, Go live). Each is its
 * own chunk, mounted the first time it opens and kept mounted after, so its
 * exit animation and any state it holds (a stream it started) stay as before.
 * Their hooks live in HostView (useWhiteboard, useStudioShow, useInteract),
 * so nothing is missed while a panel has never been opened. Everything is
 * fetched quietly a few seconds after joining (usePreloadPanels), so the
 * first open does not wait on the network.
 */

type Loader<P> = () => Promise<ComponentType<P>>;

function lazyPanel<P extends { isOpen: boolean }>(load: Loader<P>): ComponentType<P> {
  const Inner = dynamic<P>(load, { ssr: false });
  function LazyPanel(props: P) {
    const [opened, setOpened] = useState(props.isOpen);
    if (props.isOpen && !opened) setOpened(true);
    return opened ? <Inner {...props} /> : null;
  }
  return LazyPanel;
}

const loaders = {
  board: () => import('@/components/studio/whiteboard/WhiteboardPanel').then((m) => m.WhiteboardPanel),
  show: () => import('@/components/studio/show/ShowPanel').then((m) => m.ShowPanel),
  interact: () => import('@/components/studio/interact/InteractPanel').then((m) => m.InteractPanel),
  settings: () => import('@/components/studio/modals/StudioSettings').then((m) => m.StudioSettings),
  invite: () => import('@/components/studio/modals/InvitePeopleModal').then((m) => m.default),
  goLive: () => import('@/components/studio/modals/LiveStreamPanel').then((m) => m.default),
  producerLive: () => import('@/components/studio/producer/ProducerLivePanel').then((m) => m.ProducerLivePanel),
};

export const WhiteboardPanel = lazyPanel(loaders.board);
export const ShowPanel = lazyPanel(loaders.show);
export const InteractPanel = lazyPanel(loaders.interact);
export const StudioSettings = lazyPanel(loaders.settings);
export const InvitePeopleModal = lazyPanel(loaders.invite);
export const LiveStreamPanel = lazyPanel(loaders.goLive);
export const ProducerLivePanel = lazyPanel(loaders.producerLive);

const PRELOAD_AFTER_MS = 4000;

/** Fetches every panel's chunk once the studio has settled, so opening one later is instant. */
export function usePreloadPanels(ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    const id = window.setTimeout(() => {
      Object.values(loaders).forEach((load) => { load().catch(() => undefined); });
    }, PRELOAD_AFTER_MS);
    return () => window.clearTimeout(id);
  }, [ready]);
}
