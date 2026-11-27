'use client';

import { createContext, useCallback, useContext, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyedStore } from '@/lib/studio/keyedStore';
import type { GlobalAudioSetting, StudioActions, StudioParticipant, StudioState } from './studioTypes';

/**
 * The studio context in three parts (contexts/ResilientStudioContext.tsx):
 * - actions: one object for the provider's lifetime (useStudioActions), so a
 *   component that only calls getRoom or switchDevice never re-renders for state;
 * - state: the local person's flags, streams and connection (useStudioState);
 * - stores: participants and per-source volume, read per person
 *   (useParticipant, useAudioSetting), so one guest's mute re-renders their
 *   tile and audio control only.
 * useResilientStudio() still returns everything for older callers.
 */

export interface StudioStores {
  participants: KeyedStore<StudioParticipant>;
  audio: KeyedStore<GlobalAudioSetting>;
}

export const StudioActionsContext = createContext<StudioActions | null>(null);
export const StudioStateContext = createContext<StudioState | null>(null);
export const StudioStoresContext = createContext<StudioStores | null>(null);

function need<T>(value: T | null, hook: string): T {
  if (!value) throw new Error(`${hook} must be used within ResilientStudioProvider`);
  return value;
}

export const useStudioActions = (): StudioActions => need(useContext(StudioActionsContext), 'useStudioActions');
export const useStudioState = (): StudioState => need(useContext(StudioStateContext), 'useStudioState');
export const useStudioStores = (): StudioStores => need(useContext(StudioStoresContext), 'useStudioStores');

type AnyFn = (...args: never[]) => unknown;

/**
 * One object whose functions always call the latest version passed in. The
 * object and its functions never change, so it is safe as a context value and
 * as an effect dependency. Only for functions that are called, not compared.
 */
export function useStableActions<T extends Record<keyof T, AnyFn>>(latest: T): T {
  const ref = useRef(latest);
  ref.current = latest;
  const [stable] = useState(() => {
    const out: Partial<Record<keyof T, AnyFn>> = {};
    (Object.keys(latest) as (keyof T)[]).forEach((key) => {
      out[key] = ((...args: never[]) => (ref.current[key] as AnyFn)(...args)) as AnyFn;
    });
    return out as T;
  });
  return stable;
}

/** One person, or undefined when they are not here. Re-renders only when that person's entry changes. */
export function useParticipant(userId: string | null | undefined): StudioParticipant | undefined {
  const { participants } = useStudioStores();
  const subscribe = useCallback((fn: () => void) => (userId ? participants.subscribeKey(userId, fn) : () => undefined), [participants, userId]);
  const get = useCallback(() => (userId ? participants.get(userId) : undefined), [participants, userId]);
  return useSyncExternalStore(subscribe, get, get);
}

/** Who is here, in join order. Re-renders on a join or a leave only. */
export function useParticipantIds(): readonly string[] {
  const { participants } = useStudioStores();
  return useSyncExternalStore(participants.subscribeKeys, participants.keys, participants.keys);
}

/**
 * Everyone, as the Map callers used to get from the context. Re-renders on
 * any change to anyone; prefer useParticipant or useParticipantsSelector.
 * The Map is the store's own copy: read it, never mutate it.
 */
export function useParticipants(): Map<string, StudioParticipant> {
  const { participants } = useStudioStores();
  return useSyncExternalStore(participants.subscribe, participants.all, participants.all) as Map<string, StudioParticipant>;
}

/** A value derived from everyone that re-renders only when `isEqual` says it changed. */
export function useParticipantsSelector<T>(select: (all: ReadonlyMap<string, StudioParticipant>) => T, isEqual: (a: T, b: T) => boolean): T {
  const { participants } = useStudioStores();
  const fns = useRef({ select, isEqual });
  fns.current = { select, isEqual };
  const cache = useRef<{ map: ReadonlyMap<string, StudioParticipant>; value: T } | null>(null);
  const get = useCallback(() => {
    const map = participants.all();
    const c = cache.current;
    if (c && c.map === map) return c.value;
    const next = fns.current.select(map);
    const value = c && fns.current.isEqual(c.value, next) ? c.value : next;
    cache.current = { map, value };
    return value;
  }, [participants]);
  return useSyncExternalStore(participants.subscribe, get, get);
}

/** Same items in the same order, compared by reference. */
export function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

const DEFAULT_AUDIO: GlobalAudioSetting = { volume: 100, muted: false };

/** The volume and mute this tab set for one source ('<userId>-camera', '<userId>-screen'). */
export function useAudioSetting(sourceId: string): GlobalAudioSetting {
  const { audio } = useStudioStores();
  const subscribe = useCallback((fn: () => void) => audio.subscribeKey(sourceId, fn), [audio, sourceId]);
  const get = useCallback(() => audio.get(sourceId) ?? DEFAULT_AUDIO, [audio, sourceId]);
  return useSyncExternalStore(subscribe, get, get);
}

/** Every source's setting, as the context used to give it. */
export function useAudioSettings(): Map<string, GlobalAudioSetting> {
  const { audio } = useStudioStores();
  return useSyncExternalStore(audio.subscribe, audio.all, audio.all) as Map<string, GlobalAudioSetting>;
}
