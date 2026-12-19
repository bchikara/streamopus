'use client';

import { useEffect, useState } from 'react';
import { listBrands, listSetups, type Setup } from '@/components/tape/setups/api';
import { worksAfterRecording } from '@/components/tape/setups/scenes/sources';
import { DEFAULT_BRAND, type Brand } from '@/lib/stage/brand';
import type { Scene } from '@/lib/stage/scene';
import { mergeScenes } from '@/lib/edit/scenes';
import { logger } from '@/lib/logger';

/**
 * What the editor borrows from the person's Setups: their brand kit (so
 * "@accent" colours, brand fonts and "@logo" resolve the way they do live)
 * and their scenes (so a show's lower thirds, logos and tickers can be reused
 * in an edit, and a Scene source has scenes to show). Read only; loaded once
 * per page.
 */

export interface EditorKit {
  brand: Brand;
  /** Every scene of every setup, named "Scene · Setup", for "add an existing one". */
  scenes: Scene[];
  /** The same scenes without the layers that only exist live (cameras, people in the call), for drawing Scene sources. */
  drawable: Scene[];
}

const EMPTY: EditorKit = { brand: DEFAULT_BRAND, scenes: [], drawable: [] };
let loading: Promise<EditorKit> | null = null;

/** The kit from the person's setups and brands (also used by the export, app/export-layer, so both resolve alike). */
export function kitFrom(setups: Setup[] | null, brands: Brand[]): EditorKit {
  const list = setups ?? [];
  const main = list.find((s) => s.isDefault) ?? list[0];
  const brand = brands.find((b) => b.id && b.id === main?.brandId) ?? brands[0] ?? DEFAULT_BRAND;
  // The main setup first: its scenes keep their own ids.
  const scenes = mergeScenes(main ? [main, ...list.filter((s) => s !== main)] : list);
  const drawable = scenes.map((scene) => ({ ...scene, layers: scene.layers.filter((l) => worksAfterRecording({ id: l.type === 'web' && l.props.widget ? 'l-' : l.type, type: l.type })) }));
  return { brand, scenes, drawable };
}

async function load(): Promise<EditorKit> {
  const [setups, brands] = await Promise.all([listSetups(), listBrands()]);
  return kitFrom(setups, brands);
}

export function useEditorKit(): EditorKit {
  const [kit, setKit] = useState<EditorKit>(EMPTY);
  useEffect(() => {
    let alive = true;
    loading ??= load().catch((e: unknown) => { logger.warn('editor: could not load setups and brand', e); loading = null; return EMPTY; });
    void loading.then((k) => { if (alive) setKit(k); });
    return () => { alive = false; };
  }, []);
  return kit;
}
