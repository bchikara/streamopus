'use client';

import { useEffect, useState, type ComponentType } from 'react';
import dynamic from 'next/dynamic';
import { PanelBoundary } from '@/components/studio/PanelBoundary';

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

function lazyPanel<P extends { isOpen: boolean; onClose?: () => void }>(load: Loader<P>, panel: string): ComponentType<P> {
  const Inner = dynamic<P>(load, { ssr: false });
  function LazyPanel(props: P) {
    const [opened, setOpened] = useState(props.isOpen);
    if (props.isOpen && !opened) setOpened(true);
    // Its own error boundary: a crash shows a calm line in its place and is reported (PanelBoundary.tsx).
    return opened ? <PanelBoundary panel={panel} open={props.isOpen} onClose={props.onClose}><Inner {...props} /></PanelBoundary> : null;
  }
  return LazyPanel;
}

const loaders = {
  board: () => import('@/components/studio/whiteboard/WhiteboardPanel').then((m) => m.WhiteboardPanel),
  show: () => import('@/components/studio/show/ShowPanel').then((m) => m.ShowPanel),
  interact: () => import('@/components/studio/interact/InteractPanel').then((m) => m.InteractPanel),
  audience: () => import('@/components/studio/audience/AudiencePanel').then((m) => m.AudiencePanel),
  mixer: () => import('@/components/studio/mixer/MixerPanel').then((m) => m.MixerPanel),
  transcript: () => import('@/components/studio/liveTranscript/LiveTranscriptPanel').then((m) => m.LiveTranscriptPanel),
  settings: () => import('@/components/studio/modals/StudioSettings').then((m) => m.StudioSettings),
  invite: () => import('@/components/studio/modals/InvitePeopleModal').then((m) => m.default),
  goLive: () => import('@/components/studio/modals/LiveStreamPanel').then((m) => m.default),
  producerLive: () => import('@/components/studio/producer/ProducerLivePanel').then((m) => m.ProducerLivePanel),
};

export const WhiteboardPanel = lazyPanel(loaders.board, 'board');
export const ShowPanel = lazyPanel(loaders.show, 'show');
export const InteractPanel = lazyPanel(loaders.interact, 'interact');
export const AudiencePanel = lazyPanel(loaders.audience, 'audience');
export const MixerPanel = lazyPanel(loaders.mixer, 'mixer');
export const LiveTranscriptPanel = lazyPanel(loaders.transcript, 'transcript');
export const StudioSettings = lazyPanel(loaders.settings, 'settings');
export const InvitePeopleModal = lazyPanel(loaders.invite, 'invite');
export const LiveStreamPanel = lazyPanel(loaders.goLive, 'go-live');
export const ProducerLivePanel = lazyPanel(loaders.producerLive, 'producer-live');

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
