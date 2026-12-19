'use client';

import { memo, useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { AudioLines, Eraser, LayoutGrid, Loader2, Wand2 } from 'lucide-react';
import { EVERYONE, shotAt, sortedAngles, ownersOf, type AutoOptions } from '@/lib/edit/angles';
import type { PlayerEngine } from '@/lib/edit/player/engine';
import { BTN_SECONDARY, CHIP, FOCUS, KBD } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { useEditedTime } from '../usePlayer';
import { clearHere, cutAngle, here, switchesHere, type LiveAngle } from './ops';
import { useAutoAngles } from './useAutoAngles';
import { AngleSync } from './AngleSync';

/**
 * The angle viewer: every camera of the take playing in step under the program, the one on air
 * outlined. Final Cut's angle viewer and Premiere's multi-camera monitor are the reference: the angles
 * stay in view beside the result while it plays, a click (or 1-9) cuts to an angle at the playhead,
 * Option-click (or Option+1-9) switches the shot there without a cut, and 0 goes back to the layout.
 * Kept inline under the canvas, never a separate window or a dialog: cutting is done while watching.
 * Auto switch sits at the end of the strip (Descript's automatic multicam), and its result is
 * ordinary switches on the Camera row, so every one can be fixed afterwards. "Sync" opens Sync by sound
 * (AngleSync.tsx) inline under the strip, for cameras recorded apart that drift out of step.
 * Thumbnails are drawn from the player's own elements (no extra downloads), about 12 times a second.
 */

const THUMB_W = 112;
const THUMB_H = 63;
const PAINT_MS = 80;

/** Paints each angle's picture into its thumbnail, from the element the player plays it in. */
function usePainter(player: PlayerEngine, angles: LiveAngle[]) {
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const paint = (now: number) => {
      raf = requestAnimationFrame(paint);
      if (now - last < PAINT_MS) return;
      last = now;
      for (const a of angles) {
        const c = canvases.current.get(a.channel);
        const el = player.picture(a.channel);
        const ctx = c?.getContext('2d');
        if (!c || !ctx || !el || el.readyState < 2 || !el.videoWidth) continue;
        const k = Math.max(c.width / el.videoWidth, c.height / el.videoHeight);
        const sw = c.width / k; const sh = c.height / k;
        ctx.drawImage(el, (el.videoWidth - sw) / 2, (el.videoHeight - sh) / 2, sw, sh, 0, 0, c.width, c.height);
      }
    };
    raf = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(raf);
  }, [player, angles]);
  return useCallback((channel: string) => (el: HTMLCanvasElement | null) => { if (el) canvases.current.set(channel, el); else canvases.current.delete(channel); }, []);
}

const PACES: Array<{ id: string; label: string; minShot: number }> = [{ id: 'calm', label: 'Calm', minShot: 4 }, { id: 'normal', label: 'Normal', minShot: 2.5 }, { id: 'lively', label: 'Lively', minShot: 1.6 }];

/** Auto switch and Clear, with one calm line for the result. */
function AutoControls({ editor, syncing, onSync }: { editor: Editor; syncing: boolean; onSync: () => void }) {
  const { state, run } = useAutoAngles(editor);
  const [pace, setPace] = useState('normal');
  const count = switchesHere(editor);
  const options = (): Partial<AutoOptions> => ({ minShot: PACES.find((p) => p.id === pace)?.minShot ?? 2.5 });
  return (
    <div className="ml-auto flex shrink-0 flex-col items-end gap-1 pl-2">
      <div className="flex items-center gap-1.5">
        <select aria-label="Auto switch pace" value={pace} onChange={(e) => setPace(e.target.value)} title="The shortest a shot is held: calm 4 s, normal 2.5 s, lively 1.6 s"
          className={`h-8 rounded-full border-[1.5px] border-black bg-white px-2 text-[12px] font-medium ${FOCUS}`}>
          {PACES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <button type="button" data-testid="edit-angle-auto" disabled={state.step === 'working'} onClick={() => void run(options())} title="Cut to whoever is talking; the wide camera or the layout when people talk over each other"
          className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`}>
          {state.step === 'working' ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Wand2 size={13} aria-hidden />} Auto switch
        </button>
        <button type="button" data-testid="edit-angle-sync" aria-pressed={syncing} onClick={onSync} title="Line up cameras recorded apart by their sound, or nudge one by a frame"
          className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px] aria-pressed:bg-black aria-pressed:text-white`}>
          <AudioLines size={13} aria-hidden /> Sync
        </button>
        <button type="button" data-testid="edit-angle-clear" disabled={count === 0} onClick={() => clearHere(editor)} title="Remove every camera switch of this take" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`}>
          <Eraser size={13} aria-hidden /> Clear
        </button>
      </div>
      <p role="status" className="text-[11px] text-[#4A4E55]">
        {state.step === 'done' ? `${state.switches} switches made. Change any of them on the Camera row.` : state.step === 'failed' ? state.message : count ? `${count} switch${count === 1 ? '' : 'es'}` : 'No switches yet'}
      </p>
    </div>
  );
}

function AngleCard({ a, on, paint, onPick }: { a: LiveAngle; on: boolean; paint: (el: HTMLCanvasElement | null) => void; onPick: (e: MouseEvent) => void }) {
  return (
    <button type="button" data-testid="edit-angle" data-cam={a.cam} aria-pressed={on} onClick={onPick}
      title={`${a.label}: click or ${a.key || ''} cuts to it here; Option-click switches this shot`.replace(' or  ', ' ')}
      className={`relative shrink-0 overflow-hidden rounded-[8px] border-2 bg-[#121316] ${on ? 'border-black shadow-[0_0_0_2px_#C7F000]' : 'border-transparent hover:border-black'} ${FOCUS}`} style={{ width: THUMB_W, height: THUMB_H }}>
      <canvas ref={paint} width={THUMB_W * 2} height={THUMB_H * 2} className="absolute inset-0 h-full w-full" aria-hidden />
      {a.key > 0 && <span className={`${KBD} absolute left-1 top-1 !px-1 !py-0 !text-[10px]`}>{a.key}</span>}
      <span className="absolute inset-x-0 bottom-0 truncate bg-black/65 px-1.5 py-0.5 text-left text-[10px] font-semibold text-white">{a.label}</span>
    </button>
  );
}

/** The strip under the canvas; shown only when the source playing now has more than one way to film someone. */
export function AngleViewer({ editor }: { editor: Editor }) {
  const t = useEditedTime(editor.player, 10);
  const h = here(editor, t);
  const anglesKey = h.angles.map((a) => a.channel).join(',');
  // The same list while the angles are the same, so the painter is not restarted every render.
  const stable = useStableAngles(h.angles, anglesKey);
  const paint = usePainter(editor.player, stable);
  const [syncing, setSyncing] = useState(false);
  if (h.angles.length === 0) return null;
  const shot = shotAt(sortedAngles(editor.store.doc.angles), ownersOf(h.angles), h.at);
  const live = shot.solo ? shot.cams.get(shot.solo) : EVERYONE;
  const layoutOn = live === EVERYONE;
  const pick = (cam: string) => (e: MouseEvent) => { cutAngle(editor, cam, e.altKey ? 'switch' : 'cut'); };
  return (
    <>
    <div role="toolbar" aria-label="Camera angles" data-testid="edit-angles" className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-[#E3E5E8] bg-white px-3 py-2">
      <button type="button" data-testid="edit-angle" data-cam={EVERYONE} aria-pressed={layoutOn} onClick={pick(EVERYONE)} title="0 goes back to the layout (everyone, each on their camera)"
        className={`relative grid shrink-0 place-items-center rounded-[8px] border-2 bg-[#F6F7F8] text-[11px] font-semibold ${layoutOn ? 'border-black shadow-[0_0_0_2px_#C7F000]' : 'border-transparent hover:border-black'} ${FOCUS}`} style={{ width: THUMB_H, height: THUMB_H }}>
        <span className={`${KBD} absolute left-1 top-1 !px-1 !py-0 !text-[10px]`}>0</span>
        <LayoutGrid size={18} aria-hidden /><span>Layout</span>
      </button>
      {stable.map((a) => <AngleCard key={a.channel} a={a} on={!layoutOn && live === a.cam} paint={paint(a.channel)} onPick={pick(a.cam)} />)}
      {!editor.store.doc.angles?.length && <span className={CHIP}>Press 1-{Math.min(9, h.angles.length)} while it plays to cut</span>}
      <AutoControls editor={editor} syncing={syncing} onSync={() => setSyncing((v) => !v)} />
    </div>
    {syncing && h.source && <AngleSync key={h.src ?? 'take'} editor={editor} source={h.source} />}
    </>
  );
}

function useStableAngles(angles: LiveAngle[], key: string): LiveAngle[] {
  const ref = useRef<{ key: string; list: LiveAngle[] }>({ key, list: angles });
  if (ref.current.key !== key) ref.current = { key, list: angles };
  return ref.current.list;
}

/** Keeps one camera's picture in the page, unseen, while it is not on screen, so it plays in step and a switch to it shows at once. */
const Standby = memo(function Standby({ player, channel }: { player: PlayerEngine; channel: string }) {
  const host = useCallback((el: HTMLDivElement | null) => player.attach(channel, el), [player, channel]);
  return <div ref={host} aria-hidden data-standby={channel} className="pointer-events-none absolute inset-0 opacity-0" style={{ zIndex: -1 }} />;
});

/** Every camera of the source playing now that no tile shows (multicam), held in standby under the canvas. */
export function AngleHosts({ editor, seats }: { editor: Editor; seats: ReadonlyArray<{ visual?: string }> }) {
  const h = here(editor, editor.player.time);
  const shown = new Set(seats.map((s) => s.visual));
  return <>{h.angles.filter((a) => !shown.has(a.channel)).map((a) => <Standby key={a.channel} player={editor.player} channel={a.channel} />)}</>;
}
