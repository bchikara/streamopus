'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Play } from 'lucide-react';
import type { EditOverlay, MotionDir, MotionKind, OverlayMotion } from '@/lib/edit/doc';
import { hasDir, MAX_MOTION_SEC, MIN_MOTION_SEC, MOTION_DIRS, MOTION_KINDS, MOTION_LABEL, motionCss, motionFrame, motionTimes, motionToAll, newMotion, setMotion, typeable } from '@/lib/edit/overlayMotion';
import { overlayPieces } from '@/lib/edit/overlays';
import type { Layer } from '@/lib/stage/scene';
import { CARD_PICK, FOCUS, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { seenFor } from './OverlayStage';

/**
 * Entry and exit animation of one added source. Pattern from Riverside's
 * editor (In / Out, hover a preset to see it), Clipchamp's Animate tab
 * (preset tiles that play on hover, a length slider, direction arrows) and
 * CapCut (separate In and Out slots, each with its own length). Picking is
 * one click and applies at once (undo takes it back); Play shows it on the
 * canvas at the overlay's real start or end. The tile previews are UI chrome,
 * so they keep still for people who ask for reduced motion; the canvas and
 * the export always animate.
 */

type Edge = 'enter' | 'exit';
const DIR_ICON: Record<MotionDir, typeof ArrowLeft> = { left: ArrowRight, right: ArrowLeft, top: ArrowDown, bottom: ArrowUp };
const DIR_WORD: Record<MotionDir, string> = { left: 'left', right: 'right', top: 'top', bottom: 'bottom' };
const SMALL = `inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;
const PREVIEW_SEC = 1.2;
const TILE_CANVAS = { w: 160, h: 90 };
const TILE_LAYER: Layer = { id: 'tile', name: '', type: 'text', x: 25, y: 30, w: 50, h: 40, rotation: 0, opacity: 1, radius: 0, visible: true, locked: false, crop: { t: 0, r: 0, b: 0, l: 0 }, props: { text: 'Aa' } };

function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduce(q.matches);
    const on = () => setReduce(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return reduce;
}

/** A small card drawn with the same animation math as the canvas, playing in a loop while hovered or focused. */
function Tile({ kind, edge, dir, picked, onPick, still }: { kind: MotionKind | null; edge: Edge; dir: MotionDir; picked: boolean; onPick: () => void; still: boolean }) {
  const [p, setP] = useState(1);
  const [on, setOn] = useState(false);
  const raf = useRef(0);
  useEffect(() => {
    if (!on || !kind || still) { setP(1); return; }
    const t0 = performance.now();
    const step = (now: number) => {
      const s = ((now - t0) / 1000) % PREVIEW_SEC;
      const q = Math.min(1, s / 0.6);
      setP(edge === 'enter' ? q : 1 - q);
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [on, kind, edge, still]);
  const frame = kind ? motionFrame({ motion: { kind, sec: 1, dir }, edge, p }, TILE_LAYER, TILE_CANVAS) : null;
  const text = frame?.reveal !== null && frame?.reveal !== undefined ? 'Aa'.slice(0, frame.reveal) : 'Aa';
  return (
    <button type="button" aria-pressed={picked} data-testid={`motion-${edge}-${kind ?? 'none'}`} onClick={onPick} onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)} onFocus={() => setOn(true)} onBlur={() => setOn(false)} className={`${CARD_PICK} flex flex-col items-center gap-1 !p-1.5 text-[12px] font-medium`}>
      <span className="relative block h-[36px] w-full overflow-hidden rounded-[10px] bg-[#2B2E33]">
        {kind && <span className="absolute inset-0" style={motionCss(frame)}><span className="absolute grid place-items-center rounded-[4px] bg-[#C7F000] text-[11px] font-bold text-black" style={{ left: '25%', top: '30%', width: '50%', height: '40%' }}><span>{text}<span style={{ visibility: 'hidden' }}>{'Aa'.slice(text.length)}</span></span></span></span>}
      </span>
      {kind ? MOTION_LABEL[kind] : 'None'}
    </button>
  );
}

function Length({ motion, fitted, onPreview, onCommit }: { motion: OverlayMotion; fitted: number; onPreview: (sec: number) => void; onCommit: () => void }) {
  const short = fitted < motion.sec - 0.005;
  return (
    <div>
      <label className="flex items-center gap-2.5 text-[12px] text-[#4A4E55]">
        <span className="w-12 shrink-0">Length</span>
        <input type="range" min={MIN_MOTION_SEC} max={MAX_MOTION_SEC} step={0.1} value={motion.sec} aria-label="Animation length" aria-valuetext={`${motion.sec.toFixed(1)} seconds`} data-testid="motion-length"
          onChange={(e) => onPreview(Number(e.target.value))} onPointerUp={onCommit} onKeyUp={onCommit} onBlur={onCommit} className={`h-1 min-w-0 flex-1 accent-black ${FOCUS}`} />
        <span className="w-10 shrink-0 text-right tabular-nums">{motion.sec.toFixed(1)} s</span>
      </label>
      {short && <p className="mt-1 text-[12px] text-[#6B6F76]">Plays in {fitted.toFixed(2)} s so in and out fit in the time it is on screen.</p>}
    </div>
  );
}

function Directions({ edge, dir, onPick }: { edge: Edge; dir: MotionDir; onPick: (d: MotionDir) => void }) {
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label="Direction">
      <span className="w-12 shrink-0 text-[12px] text-[#4A4E55]">{edge === 'enter' ? 'From' : 'To'}</span>
      {MOTION_DIRS.map((d) => {
        const Icon = DIR_ICON[d];
        const label = `${edge === 'enter' ? 'From the' : 'To the'} ${DIR_WORD[d]}`;
        return (
          <button key={d} type="button" aria-pressed={dir === d} aria-label={label} title={label} onClick={() => onPick(d)} className={`grid h-8 w-8 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`}>
            <Icon size={14} aria-hidden className={edge === 'exit' ? 'rotate-180' : undefined} />
          </button>
        );
      })}
    </div>
  );
}

export function Animation({ editor, overlay }: { editor: Editor; overlay: EditOverlay }) {
  const { store, player } = editor;
  const [edge, setEdge] = useState<Edge>('enter');
  const still = useReducedMotion();
  const motion = overlay[edge];
  const seen = seenFor(store.doc, overlay);
  const fitted = motionTimes(overlay, seen)[edge];
  const name = overlay.layer.name;
  const kinds = MOTION_KINDS.filter((k) => k !== 'typewriter' || typeable(overlay.layer));
  const word = edge === 'enter' ? 'entry' : 'exit';
  const put = (m: OverlayMotion | null, how: 'commit' | 'preview') => {
    const next = setMotion(store.current(), overlay.id, edge, m);
    if (!next) return;
    if (how === 'preview') store.preview(next); else store.commit(next, m ? `${MOTION_LABEL[m.kind]} ${word} on ${name}` : `Removed the ${word} of ${name}`);
  };
  const play = () => {
    const parts = overlayPieces(store.doc, overlay);
    if (parts.length === 0) return;
    const from = parts[0].from;
    const to = parts[parts.length - 1].to;
    player.seek(edge === 'enter' ? Math.max(0, from - 0.3) : Math.max(from, to - fitted - 0.5));
    player.play();
  };
  const toAll = () => { const next = motionToAll(store.current(), overlay); if (next) store.commit(next, `Used ${name}’s animation on every added source`); else store.say('Every added source already animates this way.'); };
  return (
    <div className="space-y-2.5" data-testid="edit-overlay-motion">
      <div className="flex items-center gap-2">
        <div className={`${SEGMENTED} !p-0.5`} role="radiogroup" aria-label="Which animation">
          {(['enter', 'exit'] as const).map((e) => <button key={e} type="button" role="radio" aria-checked={edge === e} onClick={() => setEdge(e)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{e === 'enter' ? 'In' : 'Out'}{overlay[e] ? ` · ${MOTION_LABEL[overlay[e].kind]}` : ''}</button>)}
        </div>
        {motion && <button type="button" onClick={play} className={SMALL} data-testid="motion-play"><Play size={12} aria-hidden /> Play</button>}
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        <Tile kind={null} edge={edge} dir="left" picked={!motion} onPick={() => put(null, 'commit')} still={still} />
        {kinds.map((k) => <Tile key={k} kind={k} edge={edge} dir={motion?.dir ?? 'left'} picked={motion?.kind === k} onPick={() => put(newMotion(k, motion), 'commit')} still={still} />)}
      </div>
      {motion && hasDir(motion.kind) && <Directions edge={edge} dir={motion.dir ?? 'left'} onPick={(d) => put({ ...motion, dir: d }, 'commit')} />}
      {motion && <Length motion={motion} fitted={fitted} onPreview={(sec) => put({ ...motion, sec }, 'preview')} onCommit={() => store.settle(`Changed the ${word} length of ${name}`)} />}
      {store.doc.overlays.length > 1 && (overlay.enter || overlay.exit) && <button type="button" onClick={toAll} className={SMALL}>Use these on every added source</button>}
    </div>
  );
}
