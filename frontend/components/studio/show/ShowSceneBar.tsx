'use client';

import { useCallback } from 'react';
import type { Socket } from 'socket.io-client';
import type { LiveScene } from '@/lib/studio/routing';
import type { StudioMode } from '@/components/stage/SceneStrip';
import { FOCUS } from '@/components/tape/ui';
import { OnAirSwitch } from './ShowCards';

/**
 * The Show panel's on-air bar (docs/research/STREAM_CONTROL_PANEL.md section 5):
 * the setup's scenes as chips, the one on air filled, the one lined up in
 * Studio Mode outlined, plus the Clean feed switch. Pattern: the Streamlabs
 * Controller leads with scene buttons and OBS/vMix keep the scene switcher
 * next to the title controls, so switching never means leaving the graphics.
 * A scene switch asks nothing (OBS, Streamlabs); in Studio Mode a press lines
 * the scene up and Transition sends it. On a phone the same bar sits at the
 * bottom of the sheet, under the thumb.
 */

export interface SceneBarControl {
  scene: LiveScene | null;
  socket: Socket | null;
  sessionId: string;
  studio?: StudioMode;
}

const CHIP = `flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border-[1.5px] border-black px-3.5 text-[14px] font-medium whitespace-nowrap max-sm:min-h-12 ${FOCUS}`;

interface Props { control: SceneBarControl; clean: boolean; busy: boolean; onClean: (on: boolean) => void; phone?: boolean }

export function ShowSceneBar({ control, clean, busy, onClean, phone = false }: Props) {
  const { scene, socket, sessionId, studio } = control;
  const pick = useCallback((id: string) => {
    if (!scene) return;
    if (studio?.on) { studio.setNext(id === scene.sceneId ? null : id); return; }
    if (id !== scene.sceneId) socket?.emit('scene:set', { sessionId, setupId: scene.setupId, sceneId: id });
  }, [scene, socket, sessionId, studio]);
  return (
    <div role="group" aria-label="On air" className={`space-y-2 ${phone ? 'bg-white' : ''}`}>
      {scene && scene.scenes.length > 0 && (
        // Desktop wraps, so every scene stays one click away however many there are (studio leftovers #7: OBS's
        // scene buttons and the Streamlabs Controller grid wrap; a sideways scroll hid scenes past the panel's edge).
        // The phone keeps one row under the thumb, scrolled sideways like any phone chip row.
        <div role="radiogroup" aria-label="Scenes" data-testid="show-scene-bar" className={`-mx-1 flex gap-1.5 px-1 pb-1 ${phone ? 'overflow-x-auto' : 'flex-wrap'}`}>
          {scene.scenes.map((s) => {
            const on = s.id === scene.sceneId;
            const next = studio?.next === s.id;
            return (
              <button key={s.id} type="button" role="radio" aria-checked={on} aria-current={next ? 'step' : undefined} onClick={() => pick(s.id)}
                title={`${studio?.on ? 'Line up' : 'Put on air'}: ${s.name}${s.hotkey ? ` (${s.hotkey.toUpperCase()})` : ''}`}
                className={`${CHIP} ${on ? 'bg-black text-white' : next ? 'border-dashed bg-[#F6F7F8]' : 'bg-white hover:bg-[#F6F7F8]'}`}>
                {on && <span aria-hidden className="h-2 w-2 rounded-full bg-[#C7F000]" />}
                <span className={phone ? '' : 'max-w-[150px] truncate'}>{s.name}</span>
                {next && <span className="text-[11px] font-semibold uppercase tracking-wide">Next</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[13px] text-[#4A4E55]" title="Hotkey: G">{clean ? 'Overlays hidden on air' : 'Clean feed hides every overlay'}</span>
        {studio?.next && <button type="button" onClick={studio.transition} className={`${CHIP} bg-[#C7F000] font-semibold`}>Transition</button>}
        <OnAirSwitch label="Clean feed" on={clean} disabled={busy} onChange={onClean} />
      </div>
    </div>
  );
}
