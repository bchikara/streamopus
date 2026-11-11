'use client';

import Link from 'next/link';
import type { Socket } from 'socket.io-client';
import { useState } from 'react';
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

export function SceneStrip({ scene, socket, sessionId, canEdit, screen }: { scene: LiveScene | null | undefined; socket: Socket | null; sessionId: string; canEdit: boolean; screen?: PickedSources }) {
  const [note, setNote] = useState<string | null>(null);
  if (!scene) return null;
  return (
    <nav aria-label="Scenes" className="flex items-center justify-center gap-2 px-6 pb-2">
      <span className="text-xs font-semibold text-cue-faint">{scene.setupName}</span>
      <ul className="flex flex-wrap gap-1.5">
        {scene.scenes.map((s) => {
          const on = s.id === scene.sceneId;
          return (
            <li key={s.id}>
              <button type="button" aria-pressed={on} onClick={() => !on && socket?.emit('scene:set', { sessionId, setupId: scene.setupId, sceneId: s.id })} className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 ${on ? 'bg-cue-lime text-cue-bg' : 'bg-white/[0.06] text-cue-text hover:bg-white/[0.12]'}`}>
                {s.name}
              </button>
            </li>
          );
        })}
      </ul>
      {screen?.needs.map((k) => { const { ask, Icon } = PICK_TEXT[k]; return <button key={k} type="button" onClick={() => void screen.pick(k).then(setNote)} className="flex items-center gap-1.5 rounded-full bg-cue-lime px-3 py-1.5 text-xs font-semibold text-cue-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"><Icon className="h-3.5 w-3.5" /> {ask}</button>; })}
      {screen?.sharing.map((k) => { const { stop, Icon } = PICK_TEXT[k]; return <button key={k} type="button" onClick={() => screen.stop(k)} className="flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-cue-text hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"><Icon className="h-3.5 w-3.5" /> {stop}</button>; })}
      {note && <span role="status" className="text-xs text-cue-warn">{note}</span>}
      {canEdit && <Link href={`/dashboard/setups/${scene.setupId}/scenes?scene=${scene.sceneId}`} target="_blank" className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs text-cue-muted hover:text-cue-text"><Pencil className="h-3 w-3" /> Edit scenes</Link>}
    </nav>
  );
}
