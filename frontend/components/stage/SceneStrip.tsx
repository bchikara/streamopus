'use client';

import Link from 'next/link';
import type { Socket } from 'socket.io-client';
import { Monitor, Pencil } from 'lucide-react';
import type { LiveScene } from '@/lib/studio/routing';

/**
 * The studio's scene switcher (OBS scene list / StreamYard scenes): one click
 * changes what the stream and the Stream preview show. Host and producers only.
 */
interface ScreenSource { needsScreen: boolean; sharingScreen: boolean; pickScreen: () => Promise<void>; stopScreen: () => void }

export function SceneStrip({ scene, socket, sessionId, canEdit, screen }: { scene: LiveScene | null | undefined; socket: Socket | null; sessionId: string; canEdit: boolean; screen?: ScreenSource }) {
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
      {screen?.needsScreen && <button type="button" onClick={() => void screen.pickScreen()} className="flex items-center gap-1.5 rounded-full bg-cue-lime px-3 py-1.5 text-xs font-semibold text-cue-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"><Monitor className="h-3.5 w-3.5" /> Choose the screen for this scene</button>}
      {screen?.sharingScreen && <button type="button" onClick={screen.stopScreen} className="flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-cue-text hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"><Monitor className="h-3.5 w-3.5" /> Stop scene screen</button>}
      {canEdit && <Link href={`/dashboard/setups/${scene.setupId}/scenes?scene=${scene.sceneId}`} target="_blank" className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs text-cue-muted hover:text-cue-text"><Pencil className="h-3 w-3" /> Edit scenes</Link>}
    </nav>
  );
}
