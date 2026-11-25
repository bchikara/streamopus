'use client';

import { isOverlay, type ShowState } from '@/lib/stage/show';
import { readMotion } from '@/lib/stage/motion';
import type { Layer } from '@/lib/stage/scene';
import { Card, OnAirSwitch } from './ShowCards';
import type { StudioShow } from './useStudioShow';

/**
 * The on-air scene's own graphics (logo, text, widgets, overlays), each with
 * an on-air switch. Pattern: StreamYard's banner list and Restream's overlay
 * toggles: one press and it is on or off air, playing its in or out
 * animation (set per layer in the scene editor) the same in the studio and
 * on the stream. Never changes the saved scene.
 */

/** Graphics the host may switch live: what Clean feed would hide, never people, cameras or sound. */
export const switchable = (layers: Layer[]): Layer[] => layers.filter((l) => isOverlay(l) && !l.id.startsWith('show-')).slice(0, 20);

export function GraphicsCard({ layers, show, run, busy }: { layers: Layer[]; show: ShowState | null; run: StudioShow['run']; busy: boolean }) {
  const list = switchable(layers);
  if (!list.length) return null;
  return (
    <Card title="Graphics">
      <ul className="divide-y divide-[#E3E5E8]">
        {list.map((l) => {
          const on = show?.layers?.[l.id]?.on ?? l.visible;
          const moves = Boolean(readMotion(l.props));
          return (
            <li key={l.id} className="flex items-center justify-between gap-2 py-1.5">
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-medium">{l.name}</span>
                {moves && <span className="block text-[12px] text-[#4A4E55]">Animates in and out</span>}
              </span>
              <OnAirSwitch label={`${l.name} on air`} on={on} disabled={busy} onChange={(v) => void run({ type: 'layer', id: l.id, on: v })} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
