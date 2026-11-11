'use client';

import Link from 'next/link';
import type { Socket } from 'socket.io-client';
import { useCallback, useEffect, useState } from 'react';
import { Gamepad2, Monitor, Pencil } from 'lucide-react';
import type { LiveScene } from '@/lib/studio/routing';

/**
 * The studio's scene switcher (OBS scene list / StreamYard scenes): one click
 * changes what the stream and the Stream preview show. Host and producers only.
 */
type Picked = 'display' | 'desktop';
interface PickedSources { needs: readonly Picked[]; sharing: readonly Picked[]; pick: (k: Picked) => Promise<string | null>; stop: (k: Picked) => void }
const PICK_TEXT: Record<Picked, { ask: string; stop: string; Icon: typeof Monitor }> = {
  display: { ask: 'Choose the screen for this scene', stop: 'Stop scene screen', Icon: Monitor },
  desktop: { ask: 'Choose the game or desktop sound', stop: 'Stop desktop sound', Icon: Gamepad2 },
};

/** Studio Mode (OBS): picking a scene stages it in Preview; Transition sends it live. */
export interface StudioMode { on: boolean; toggle: () => void; next: string | null; setNext: (id: string | null) => void }

/** Scene hotkeys (set per scene in the editor). In Studio Mode a hotkey picks into Preview, like OBS. */
function useSceneHotkeys(scene: LiveScene | null | undefined, go: (id: string) => void) {
  useEffect(() => {
    if (!scene) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return;
      const hit = scene.scenes.find((s) => s.hotkey && s.hotkey.toLowerCase() === e.key.toLowerCase());
      if (hit) { e.preventDefault(); go(hit.id); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scene, go]);
}

export function SceneStrip({ scene, socket, sessionId, canEdit, screen, studio }: { scene: LiveScene | null | undefined; socket: Socket | null; sessionId: string; canEdit: boolean; screen?: PickedSources; studio?: StudioMode }) {
  const [note, setNote] = useState<string | null>(null);
  const goLive = useCallback((id: string) => { if (scene && id !== scene.sceneId) socket?.emit('scene:set', { sessionId, setupId: scene.setupId, sceneId: id }); }, [scene, socket, sessionId]);
  const pick = useCallback((id: string) => (studio?.on ? studio.setNext(id === scene?.sceneId ? null : id) : goLive(id)), [studio, goLive, scene?.sceneId]);
  useSceneHotkeys(scene, pick);
  if (!scene) return null;
  return (
    <nav aria-label="Scenes" className="flex items-center justify-center gap-2 px-6 pb-2">
      <span className="text-xs font-semibold text-cue-faint">{scene.setupName}</span>
      <ul className="flex flex-wrap gap-1.5">
        {scene.scenes.map((s) => {
          const on = s.id === scene.sceneId;
          const staged = studio?.on && studio.next === s.id;
          return (
            <li key={s.id}>
              <button type="button" aria-pressed={on} aria-current={staged ? 'step' : undefined} onClick={() => pick(s.id)} title={s.hotkey ? `Hotkey ${s.hotkey}` : undefined}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 ${on ? 'bg-cue-lime text-cue-bg' : staged ? 'bg-white/[0.06] text-cue-text ring-2 ring-dashed ring-cue-lime/70' : 'bg-white/[0.06] text-cue-text hover:bg-white/[0.12]'}`}>
                {s.name}{s.hotkey && <kbd className={`rounded px-1 font-sans text-[10px] ${on ? 'bg-black/15' : 'bg-white/10 text-cue-muted'}`}>{s.hotkey}</kbd>}
              </button>
            </li>
          );
        })}
      </ul>
      {studio && (
        <>
          <button type="button" aria-pressed={studio.on} onClick={studio.toggle} title="Studio Mode: line up the next scene in Preview, then transition" className={`rounded-full px-3 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 ${studio.on ? 'bg-white text-cue-bg' : 'bg-white/[0.06] text-cue-muted hover:text-cue-text'}`}>Studio Mode</button>
          {studio.on && <button type="button" disabled={!studio.next} onClick={() => { if (studio.next) { goLive(studio.next); studio.setNext(null); } }} className="rounded-full bg-cue-lime px-3 py-1.5 text-xs font-semibold text-cue-bg disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50">Transition</button>}
        </>
      )}
      {screen?.needs.map((k) => { const { ask, Icon } = PICK_TEXT[k]; return <button key={k} type="button" onClick={() => void screen.pick(k).then(setNote)} className="flex items-center gap-1.5 rounded-full bg-cue-lime px-3 py-1.5 text-xs font-semibold text-cue-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"><Icon className="h-3.5 w-3.5" /> {ask}</button>; })}
      {screen?.sharing.map((k) => { const { stop, Icon } = PICK_TEXT[k]; return <button key={k} type="button" onClick={() => screen.stop(k)} className="flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-cue-text hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"><Icon className="h-3.5 w-3.5" /> {stop}</button>; })}
      {note && <span role="status" className="text-xs text-cue-warn">{note}</span>}
      {canEdit && <Link href={`/dashboard/setups/${scene.setupId}/scenes?scene=${scene.sceneId}`} target="_blank" className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs text-cue-muted hover:text-cue-text"><Pencil className="h-3 w-3" /> Edit scenes</Link>}
    </nav>
  );
}
