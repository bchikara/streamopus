'use client';

import type { Socket } from 'socket.io-client';
import { useCallback, useEffect, useState } from 'react';
import { Gamepad2, Monitor, Pencil } from 'lucide-react';
import type { LiveScene } from '@/lib/studio/routing';
import { SceneSetupChoice } from './SceneSetupChoice';
import { scenesWithScreen } from '@/lib/stage/noShare';

/**
 * Scene switching (OBS scene list): one click changes what the stream shows.
 * Host and producers only.
 */
type Picked = 'display' | 'desktop';
interface PickedSources { needs: readonly Picked[]; sharing: readonly Picked[]; pick: (k: Picked) => Promise<string | null>; stop: (k: Picked) => void }
const PICK_TEXT: Record<Picked, { ask: string; stop: string; Icon: typeof Monitor }> = {
  // One share path (StreamYard): this and the dock's Share both fill the scene's Screen, which is what viewers get.
  display: { ask: 'Share your screen into the scene', stop: 'Stop sharing your screen', Icon: Monitor },
  desktop: { ask: 'Choose the game or desktop sound', stop: 'Stop desktop sound', Icon: Gamepad2 },
};

/**
 * Studio Mode (OBS): picking a scene stages it in Preview; Transition sends it live.
 * `on` is this person's view setting; `next` is shared by the crew (components/stage/useStudioMode.ts).
 */
export interface StudioMode { on: boolean; toggle: () => void; next: string | null; setNext: (id: string | null) => void; transition: () => void; /** Who lined up `next` ('you' or their name). */ by: string | null }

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

interface SceneControlProps { scene: LiveScene | null | undefined; socket: Socket | null; sessionId: string; studio?: StudioMode }

function useScenePick({ scene, socket, sessionId, studio }: SceneControlProps) {
  const goLive = useCallback((id: string) => { if (scene && id !== scene.sceneId) socket?.emit('scene:set', { sessionId, setupId: scene.setupId, sceneId: id }); }, [scene, socket, sessionId]);
  const pick = useCallback((id: string) => (studio?.on ? studio.setNext(id === scene?.sceneId ? null : id) : goLive(id)), [studio, goLive, scene?.sceneId]);
  return { goLive, pick };
}

/** Always mounted: scene hotkeys work while the Scenes panel is closed. Renders nothing. */
export function SceneHotkeys(p: SceneControlProps) {
  const { pick } = useScenePick(p);
  useSceneHotkeys(p.scene, pick);
  return null;
}

/** Which scenes viewers see the shared screen in, so it is never a guess which share goes out. */
function ShareNote({ scene, sharing }: { scene: LiveScene; sharing: boolean }) {
  const names = scenesWithScreen(scene).map((s) => s.name);
  if (!names.length) return null;
  return <p className="text-[12px] text-[#4A4E55]">{sharing ? `Viewers see your screen in ${names.join(', ')}.` : `${names.join(', ')} ${names.length === 1 ? 'shows' : 'show'} a screen. Share from here or the Share button below.`}</p>;
}

const SMALL ='inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-3 py-1.5 text-[13px] font-medium text-black transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

/**
 * The scene list inside the Scenes panel (OBS: preview above, scenes below).
 * It used to be a chip strip under the stage, which every podcaster saw;
 * now it is one rail tab away and the stage keeps the room.
 */
export function SceneList({ scene, socket, sessionId, canEdit, screen, studio, onAir = false, onEdit }: SceneControlProps & { canEdit: boolean; screen?: PickedSources; /** A stream or the finished show is really going out (lib/studio/sceneVisibility.ts onAir). */ onAir?: boolean; onEdit?: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const { pick } = useScenePick({ scene, socket, sessionId, studio });
  // The host picks a setup here (its scenes arrive for everyone); producers cannot open the host's setups, so they are told who picks one.
  if (!scene) return canEdit ? <SceneSetupChoice socket={socket} sessionId={sessionId} /> : <p className="text-[13px] text-[#4A4E55]">No setup is in use yet. The host picks one; its scenes show up here.</p>;
  return (
    <section aria-label="Scenes" className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[13px] text-[#4A4E55]">Setup <span className="font-semibold text-black">{scene.setupName}</span></p>
        {/* Opens the scene editor over the studio, not a new tab (StudioSceneEditor.tsx); host and producers alike. */}
        {onEdit && <button type="button" onClick={onEdit} className="inline-flex items-center gap-1 rounded text-[13px] text-[#4A4E55] underline-offset-4 hover:text-black hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"><Pencil className="h-3 w-3" aria-hidden /> Edit</button>}
      </div>
      <ul className="divide-y divide-black/10 overflow-hidden rounded-[16px] border-[1.5px] border-black">
        {scene.scenes.map((s) => {
          const on = s.id === scene.sceneId;
          const staged = Boolean(studio?.next) && studio?.next === s.id;
          return (
            <li key={s.id}>
              <button type="button" aria-pressed={on} aria-current={staged ? 'step' : undefined} onClick={() => pick(s.id)}
                className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-[14px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-black ${on ? 'bg-[#C7F000] font-semibold' : staged ? 'bg-[#F6F7F8] font-medium' : 'hover:bg-[#F6F7F8]'}`}>
                <span className="min-w-0 flex-1 truncate">{s.name}</span>
                {/* OBS calls it Program until you stream; StreamYard and Restream show LIVE only while broadcasting: "Ready" until something really goes out. */}
                {on && (onAir
                  ? <span className="rounded-full bg-[#FF3B1F] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">On air</span>
                  : <span className="rounded-full bg-black px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">Ready</span>)}
                {staged && <span className="rounded-full border-[1.5px] border-black px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">Next</span>}
                {s.hotkey && <kbd className="grid h-6 min-w-6 place-items-center rounded-md border border-black/20 bg-white px-1 font-sans text-[11px] text-[#4A4E55]">{s.hotkey}</kbd>}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {studio && (
          <button type="button" aria-pressed={studio.on} onClick={studio.toggle} title="Line up the next scene in a preview, then send it live" className={`${SMALL} ${studio.on ? 'bg-black text-white' : 'bg-white hover:bg-[#F6F7F8]'}`}>Studio Mode {studio.on ? 'on' : 'off'}</button>
        )}
        {studio && (studio.on || studio.next) && <button type="button" disabled={!studio.next} onClick={studio.transition} className={`${SMALL} bg-[#C7F000] font-semibold disabled:opacity-40`}>Transition</button>}
        {studio?.next && <button type="button" onClick={() => studio.setNext(null)} className={`${SMALL} bg-white hover:bg-[#F6F7F8]`}>Clear next</button>}
        {screen?.needs.map((k) => { const { ask, Icon } = PICK_TEXT[k]; return <button key={k} type="button" onClick={() => void screen.pick(k).then(setNote)} className={`${SMALL} bg-[#C7F000]`}><Icon className="h-3.5 w-3.5" /> {ask}</button>; })}
        {screen?.sharing.map((k) => { const { stop, Icon } = PICK_TEXT[k]; return <button key={k} type="button" onClick={() => screen.stop(k)} className={`${SMALL} bg-white hover:bg-[#F6F7F8]`}><Icon className="h-3.5 w-3.5" /> {stop}</button>; })}
      </div>
      {studio?.next && studio.by && <p className="text-[12px] text-[#4A4E55]">Lined up by {studio.by}</p>}
      {screen && <ShareNote scene={scene} sharing={screen.sharing.includes('display')} />}
      {note && <p role="status" className="text-[13px] text-[#4A4E55]">{note}</p>}
      {scene.scenes.some((s) => s.hotkey) && <p className="text-[12px] text-[#4A4E55]">Scene hotkeys work with this panel closed.</p>}
    </section>
  );
}
