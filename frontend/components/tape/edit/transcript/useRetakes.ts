'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PlacedRetakes, RetakeGroup } from '@/lib/edit/retakes';

/**
 * Find retakes and Tighten's data and the person's choices. The fetcher is
 * handed in (the panel never talks to the server itself). What was found is
 * asked for once when the tab opens, and again quietly while the sound
 * levels are still being drawn. Choices ("Keep both", "Use this one
 * instead", "Dismiss") are the person's: kept in this browser per edit and
 * per version of what was found, so they survive closing the panel; a
 * corrected transcript or a new mark starts fresh.
 *
 * The AI check is optional: without a model on the server it says so in one
 * calm line and everything else works from the words and sound alone.
 */

export interface AiInfo { available: boolean; message?: string }
export interface RetakesFound extends PlacedRetakes { ai: AiInfo }
export interface Verdict { id: string; retake: boolean; keep: number }
export type RefineAnswer = { status: 'ok'; verdicts: Verdict[] } | { status: 'off'; message: string } | { status: 'failed'; message: string };
export interface RetakesFetcher {
  load: () => Promise<RetakesFound | null>;
  /** The AI check of the take's groups (ids as the server sends them, before placing). */
  refine: () => Promise<RefineAnswer>;
  /** Where choices are kept in this browser, e.g. the edit id. */
  key: string;
}

export type RetakesStatus = 'idle' | 'looking' | 'ready' | 'failed';
export type AiState = { state: 'idle' } | { state: 'checking' } | { state: 'done'; changed: number } | { state: 'off' | 'failed'; message: string };
interface Choices { dismissed: string[]; keepers: Record<string, number> }

const LEVELS_RETRY_MS = 6000;
const LEVELS_TRIES = 20;
const EMPTY: Choices = { dismissed: [], keepers: {} };

function readChoices(key: string): Choices {
  try {
    const raw = window.localStorage.getItem(key);
    const v = raw ? (JSON.parse(raw) as Partial<Choices>) : null;
    return { dismissed: Array.isArray(v?.dismissed) ? v.dismissed.filter((x): x is string => typeof x === 'string') : [], keepers: v?.keepers && typeof v.keepers === 'object' ? v.keepers : {} };
  } catch { return EMPTY; }
}
function writeChoices(key: string, c: Choices): void {
  try { window.localStorage.setItem(key, JSON.stringify(c)); } catch { /* private window: choices last for this visit */ }
}

function useChoices(storeKey: string | null) {
  const [choices, setChoices] = useState<Choices>(EMPTY);
  useEffect(() => { setChoices(storeKey ? readChoices(storeKey) : EMPTY); }, [storeKey]);
  const update = useCallback((fn: (c: Choices) => Choices) => setChoices((c) => { const next = fn(c); if (storeKey) writeChoices(storeKey, next); return next; }), [storeKey]);
  return [choices, update] as const;
}

export function useRetakes(fetcher: RetakesFetcher | undefined) {
  const [status, setStatus] = useState<RetakesStatus>('idle');
  const [found, setFound] = useState<RetakesFound | null>(null);
  const [ai, setAi] = useState<AiState>({ state: 'idle' });
  const run = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => { run.current++; window.clearTimeout(timer.current); }, []);

  const look = useCallback(() => {
    if (!fetcher) return;
    const mine = ++run.current;
    window.clearTimeout(timer.current);
    setStatus((s) => (s === 'ready' ? s : 'looking'));
    const ask = (tries: number) => {
      fetcher.load().then((answer) => {
        if (run.current !== mine) return;
        if (!answer) { setStatus((s) => (s === 'ready' ? s : 'failed')); return; }
        setFound(answer);
        setStatus('ready');
        if (answer.levels === 'preparing' && tries < LEVELS_TRIES) timer.current = window.setTimeout(() => ask(tries + 1), LEVELS_RETRY_MS);
      }).catch(() => { if (run.current === mine) setStatus((s) => (s === 'ready' ? s : 'failed')); });
    };
    ask(0);
  }, [fetcher]);

  const asked = useRef(false);
  useEffect(() => { if (status !== 'idle') asked.current = true; }, [status]);
  useEffect(() => { if (asked.current) look(); }, [look]);

  const storeKey = fetcher && found ? `cue:retakes:${fetcher.key}:${found.version}` : null;
  const [choices, update] = useChoices(storeKey);
  const dismissed = useMemo(() => new Set(choices.dismissed), [choices.dismissed]);
  const keeperOf = useCallback((g: RetakeGroup) => {
    const k = choices.keepers[g.id];
    return typeof k === 'number' && k >= 0 && k < g.attempts.length ? k : g.keeper;
  }, [choices.keepers]);
  const setKeeper = useCallback((id: string, k: number) => update((c) => ({ ...c, keepers: { ...c.keepers, [id]: k } })), [update]);
  const dismiss = useCallback((id: string) => update((c) => ({ ...c, dismissed: Array.from(new Set([...c.dismissed, id])) })), [update]);
  const bringBack = useCallback(() => update((c) => ({ ...c, dismissed: [] })), [update]);

  const refine = useCallback(async () => {
    if (!fetcher || !found) return;
    setAi({ state: 'checking' });
    const answer = await fetcher.refine().catch((): RefineAnswer => ({ status: 'failed', message: 'The AI check did not answer this time.' }));
    if (answer.status !== 'ok') { setAi({ state: answer.status, message: answer.message }); return; }
    let changed = 0;
    const next: Choices = { dismissed: [...choices.dismissed], keepers: { ...choices.keepers } };
    for (const v of answer.verdicts) {
      // The AI checks the take's own groups, placed first ("0:").
      const id = `0:${v.id}`;
      const g = found.retakes.find((x) => x.id === id);
      if (!g) continue;
      if (!v.retake && !next.dismissed.includes(id)) { next.dismissed.push(id); changed++; } else if (v.retake && v.keep !== keeperOf(g)) { next.keepers[id] = v.keep; changed++; }
    }
    update(() => next);
    setAi({ state: 'done', changed });
  }, [fetcher, found, update, keeperOf, choices]);

  return { status, found, look, dismissed, keeperOf, setKeeper, dismiss, bringBack, ai, refine };
}

export type RetakesState = ReturnType<typeof useRetakes>;
