'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { overlayClock, overlaysAt } from '@/lib/edit/overlays';
import { steer } from '@/lib/edit/playback';
import type { EditOverlay } from '@/lib/edit/doc';
import { logger } from '@/lib/logger';
import type { Editor } from '../editor';

/**
 * Runs what the stage renderer draws on the editor's clock instead of the
 * wall clock. The renderer (components/stage/LayerStage.tsx) is the live
 * one: its videos autoplay and its ticker is a CSS animation. Here, every
 * frame, each video overlay is held to "seconds of this overlay shown so far"
 * (lib/edit/overlays.ts overlayClock): paused and seeked while the player is
 * paused or scrubbing, playing and gently steered while it plays (the same
 * rule as the take's own files, lib/edit/playback.ts steer). A ticker's
 * animation is set to the same time. Nothing in the renderer changes.
 */

const ALIGN_SEC = 0.03;
/** A video that has played to its end holds its last frame. */
const END_SEC = 0.04;

interface Held { steering: boolean; error: number }

function wanted(el: HTMLVideoElement, o: EditOverlay, shown: number): { at: number; ended: boolean } {
  const length = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
  if (!length) return { at: shown, ended: false };
  if (o.layer.props.loop) return { at: shown % length, ended: false };
  return shown >= length - END_SEC ? { at: Math.max(0, length - END_SEC), ended: true } : { at: shown, ended: false };
}

function driveVideo(el: HTMLVideoElement, o: EditOverlay, shown: number, running: boolean, rate: number, held: Held): void {
  const { at, ended } = wanted(el, o, shown);
  const silent = Boolean(o.layer.muted) || Boolean(o.layer.props.muted);
  el.muted = silent;
  el.volume = Math.min(1, Math.max(0, o.layer.volume ?? 1));
  el.loop = Boolean(o.layer.props.loop);
  held.error = el.currentTime - at;
  if (!running || ended || el.readyState < 2) {
    if (!el.paused) el.pause();
    if (Math.abs(held.error) > ALIGN_SEC && !el.seeking && el.readyState >= 1) el.currentTime = at;
    held.steering = false;
    return;
  }
  if (el.paused) {
    if (Math.abs(held.error) > ALIGN_SEC) el.currentTime = at;
    el.playbackRate = rate;
    void el.play().catch((e: unknown) => { if ((e as Error)?.name !== 'AbortError') logger.warn('editor: an added video would not play', e); });
    return;
  }
  // Across a loop the error is measured the short way round.
  const length = el.duration;
  const error = o.layer.props.loop && Number.isFinite(length) && Math.abs(held.error) > length / 2 ? held.error - Math.sign(held.error) * length : held.error;
  const s = steer(error, held.steering, silent);
  held.steering = s.action === 'steer';
  if (s.action === 'seek') { el.currentTime = at; return; }
  if (Math.abs(el.playbackRate - rate * s.speed) > 0.001) el.playbackRate = rate * s.speed;
}

export function useOverlayClock(host: RefObject<HTMLElement | null>, editor: Editor): void {
  const { player } = editor;
  const live = useRef(editor);
  live.current = editor;
  useEffect(() => {
    const held = new Map<string, Held>();
    const off = player.onTime((t) => {
      const root = host.current;
      if (!root) return;
      const doc = live.current.store.current();
      const state = player.getState();
      const running = state.playing && !state.waiting && state.rate > 0;
      for (const o of overlaysAt(doc, t)) {
        const shown = overlayClock(doc, o, t) ?? 0;
        const frame = root.querySelector<HTMLElement>(`[data-layer="${o.layer.id}"]`);
        if (!frame) continue;
        if (o.layer.type === 'video') {
          const el = frame.querySelector('video');
          if (!el) continue;
          const h = held.get(o.id) ?? { steering: false, error: 0 };
          held.set(o.id, h);
          driveVideo(el, o, shown, running, state.rate, h);
        } else if (o.layer.type === 'widget' && o.layer.props.kind === 'ticker') {
          for (const a of frame.getAnimations({ subtree: true })) { if (a.playState !== 'paused') a.pause(); a.currentTime = shown * 1000; }
        }
      }
    });
    // For measuring sync from a test or a console (reads only): each video overlay's slip from the clock, seconds.
    (window as unknown as { __cueOverlays?: () => Array<{ id: string; error: number }> }).__cueOverlays = () => Array.from(held, ([id, h]) => ({ id, error: h.error }));
    return off;
  }, [host, player]);
}
