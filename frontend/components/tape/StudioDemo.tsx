'use client';

import { useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotionConfig } from 'framer-motion';
import { Check, ChevronsLeftRight, HardDrive, MonitorSmartphone, SignalLow, Square, WifiLow, WifiOff, Wifi, X } from 'lucide-react';
import { INK, RED } from './art-kit';
import { timecode } from './episode';
import { InViewVideo } from './InViewVideo';
import { PoorConnectionCanvas } from './PoorConnectionCanvas';
import { PEOPLE, useStudio, type Network, type Person, type Phase, type Tracks } from './useStudio';
import { rovingKeyDown } from '@/lib/a11y/roving';

/**
 * The playable studio, drawn in the landing's line style around real cameras.
 * Two device tiles, each recording its own person locally, each streaming its file
 * up to the project. A slow connection blurs what the call sees of Maya while
 * her recording stays sharp; going offline breaks HER line and freezes HER tile
 * (Discord/FaceTime pattern: the problem lives on the affected person, never
 * over the room), while her local recording keeps counting. Reconnecting lets
 * the upload catch up. This is what Cue's segmented recorder actually does.
 *
 * From lg up it is one 1200x640 drawing: HTML pieces are placed in % of it so
 * the scene scales as one picture, text in cqw. Below lg the same pieces flow
 * as a vertical diagram (Stripe and Riverside re-flow their diagrams on phones
 * instead of shrinking them): the project on top, one labelled upload line per
 * person, the device cards full width (two up from md), at readable 14px.
 * Everything inside the cards is sized in em so both layouts share one tile.
 */

const W = 1200;
const H = 640;
const at = (x: number, y: number, w: number) => ({
  '--l': `${(x / W) * 100}%`, '--t': `${(y / H) * 100}%`, '--w': `${(w / W) * 100}%`,
}) as React.CSSProperties;
const PLACED = 'lg:absolute lg:left-[var(--l)] lg:top-[var(--t)] lg:w-[var(--w)]';
const TILE_X: Record<Person['id'], number> = { maya: 60, sam: 660 };

export function StudioDemo() {
  const { phase, network, online, tracks, record, stop, setNetwork } = useStudio();
  const recording = phase === 'recording';
  const slow = network === 'slow';

  return (
    <div>
      <div className="[container-type:inline-size]">
        <div className="mx-auto grid max-w-[480px] gap-3 text-[14px] md:max-w-none md:grid-cols-2 md:gap-4 lg:relative lg:block lg:aspect-[1200/640] lg:text-[clamp(9px,1.3cqw,15px)]">
          <SceneLines phase={phase} online={online} slow={slow} />
          <ProjectBox phase={phase} tracks={tracks} online={online} slow={slow} />
          <FlowLines phase={phase} online={online} slow={slow} />
          {PEOPLE.map((p) => (
            <DeviceTile key={p.id} person={p} phase={phase} elapsed={tracks.elapsed} frozen={p.id === 'maya' && !online && recording} slow={p.id === 'maya' && slow && recording} />
          ))}
        </div>
      </div>
      <ControlDock phase={phase} network={network} tracks={tracks} record={record} stop={stop} setNetwork={setNetwork} />
    </div>
  );
}

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

/**
 * Recording controls as one floating bar (Riverside / Zoom pattern): the
 * transport, the running clock and Maya's internet as a three-way choice.
 * Slow is the one worth trying: it is the everyday case, and it shows the
 * difference between what the call sees and what Cue records. The line under
 * the bar says what to do next and what just happened.
 */
const NETWORKS: { id: Network; label: string }[] = [
  { id: 'good', label: 'Good' },
  { id: 'slow', label: 'Slow' },
  { id: 'offline', label: 'Offline' },
];

function ControlDock({ phase, network, tracks, record, stop, setNetwork }: {
  phase: Phase; network: Network; tracks: Tracks; record: () => void; stop: () => void; setNetwork: (n: Network) => void;
}) {
  const recording = phase === 'recording';
  const done = phase === 'saved' && PEOPLE.every((p) => tracks.uploaded[p.id] >= tracks.elapsed - 0.01);
  const hint = phase === 'idle' ? "Press Record, then make Maya's internet slow."
    : recording && network === 'good' ? 'Now set Maya to Slow and compare the two halves of her picture.'
    : recording && network === 'slow' ? 'Sam sees her blurry. Cue still records her in full quality.'
    : recording ? "Sam can't see her right now. Her device is still recording."
    : done ? 'Both tracks are in your project, complete.' : 'Stopped. Finishing the uploads.';
  return (
    <div className="mt-6 flex flex-col items-center gap-3 sm:mt-8">
      <div className="flex w-full max-w-[480px] items-center justify-between gap-1.5 rounded-full border-2 border-black bg-white p-1 shadow-[0_3px_0_0_#000] sm:w-auto sm:max-w-full sm:justify-center sm:p-1.5 sm:shadow-[0_4px_0_0_#000]">
        {recording ? (
          <button type="button" onClick={stop} className={`flex shrink-0 items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3.5 py-2 text-[14px] font-medium text-black hover:bg-[#F6F7F8] sm:px-5 sm:py-2.5 sm:text-[15px] ${FOCUS}`}>
            <Square size={11} className="fill-current" /> Stop
          </button>
        ) : (
          <button type="button" onClick={record} className={`flex shrink-0 items-center gap-2 rounded-full border-2 border-black bg-[#FF3B1F] px-3.5 py-2 text-[14px] font-semibold text-black shadow-[0_2px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-none motion-reduce:transition-none sm:px-5 sm:py-2.5 sm:text-[15px] sm:shadow-[0_3px_0_0_#000] ${FOCUS}`}>
            <span className="h-2.5 w-2.5 rounded-full bg-white" />
            {phase === 'saved' ? <>Record<span className="hidden sm:inline">&nbsp;again</span></> : 'Record'}
          </button>
        )}
        <span className="hidden items-center gap-2 px-3 text-[15px] font-medium tabular-nums sm:flex">
          <span className={`h-2 w-2 rounded-full ${recording ? 'animate-pulse bg-[#FF3B1F] motion-reduce:animate-none' : 'bg-[#C9CDD2]'}`} />
          {timecode(tracks.elapsed)}
        </span>
        <span className="hidden h-7 w-px bg-[#E3E5E8] sm:block" />
        <span className={`hidden pl-2 pr-1 text-[14px] font-medium sm:inline ${recording ? '' : 'text-[#6B6F76]'}`}>Maya&apos;s internet</span>
        <div role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="Maya's internet" className="flex min-w-0 rounded-full bg-[#F6F7F8] p-0.5 sm:border-[1.5px] sm:border-black sm:bg-white sm:p-1">
          {NETWORKS.map((n) => {
            const on = network === n.id;
            const tone = n.id === 'offline' ? RED : n.id === 'slow' ? '#F5A623' : INK;
            return (
              <button
                key={n.id}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!recording}
                onClick={() => setNetwork(n.id)}
                className={`flex min-h-[36px] items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:text-[#9AA0A8] sm:min-h-0 sm:px-3 sm:py-1.5 sm:text-[14px] ${FOCUS} ${on && recording ? 'bg-black text-white' : 'hover:bg-[#EEF0F2] sm:hover:bg-[#F6F7F8]'}`}
              >
                {n.id === 'good' && <Wifi size={14} className="hidden sm:block" />}
                {n.id === 'slow' && <WifiLow size={14} className="hidden sm:block" />}
                {n.id === 'offline' && <WifiOff size={14} className="hidden sm:block" />}
                <span>{n.label}</span>
                {on && recording && <span className="h-1.5 w-1.5 rounded-full" style={{ background: tone }} />}
              </button>
            );
          })}
        </div>
      </div>
      <p className="max-w-[40ch] text-center text-[14px] text-[#6B6F76] sm:max-w-none" aria-live="polite">{hint}</p>
    </div>
  );
}

/** The upload lines from each device to the project, behind the HTML pieces (the lg scene). */
function SceneLines({ phase, online, slow }: { phase: Phase; online: boolean; slow: boolean }) {
  const moving = phase !== 'idle';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 hidden h-full w-full lg:block" aria-hidden>
      <UploadLine d="M300 226 C 300 186, 520 214, 520 172" broken={!online && phase === 'recording'} moving={moving} slow={slow && phase === 'recording'} />
      <UploadLine d="M900 226 C 900 186, 680 214, 680 172" broken={false} moving={moving} />
      {!online && phase === 'recording' && (
        <g>
          <circle cx="418" cy="200" r="17" fill="#fff" stroke={RED} strokeWidth={2} />
          <path d="M410 192 l16 16 M426 192 l-16 16" stroke={RED} strokeWidth={2.4} strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
}

/**
 * The same two upload lines in the stacked layout below lg: one per person,
 * named, running up into the project card. Stacked (below md) they are two
 * straight lanes; two up (md) they curve from each card's centre.
 */
function FlowLines({ phase, online, slow }: { phase: Phase; online: boolean; slow: boolean }) {
  const moving = phase !== 'idle';
  const broken = !online && phase === 'recording';
  const mayaSlow = slow && phase === 'recording';
  const mayaTone = broken ? 'text-[#C42A14]' : mayaSlow ? 'text-[#B5770F]' : 'text-[#6B6F76]';
  return (
    <div className="relative -my-1 h-11 md:col-span-2 md:-my-2 md:h-12 lg:hidden" aria-hidden>
      <svg viewBox="0 0 100 44" preserveAspectRatio="none" className="absolute inset-0 h-full w-full md:hidden">
        <UploadLine d="M38 44 V0" broken={broken} moving={moving} slow={mayaSlow} fluid />
        <UploadLine d="M62 44 V0" broken={false} moving={moving} fluid />
      </svg>
      <svg viewBox="0 0 100 48" preserveAspectRatio="none" className="absolute inset-0 hidden h-full w-full md:block">
        <UploadLine d="M25 48 C 25 24, 46 24, 46 0" broken={broken} moving={moving} slow={mayaSlow} fluid />
        <UploadLine d="M75 48 C 75 24, 54 24, 54 0" broken={false} moving={moving} fluid />
      </svg>
      <span className={`absolute right-[calc(62%+18px)] top-1/2 -translate-y-1/2 text-[12px] font-medium md:right-[calc(64%+18px)] ${mayaTone}`}>Maya</span>
      <span className="absolute left-[calc(62%+18px)] top-1/2 -translate-y-1/2 text-[12px] font-medium text-[#6B6F76] md:left-[calc(64%+18px)]">Sam</span>
      {broken && (
        <span className="absolute left-[38%] top-1/2 grid h-6 w-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-[#FF3B1F] bg-white md:left-[35%]">
          <X className="h-3.5 w-3.5 text-[#FF3B1F]" strokeWidth={3} />
        </span>
      )}
    </div>
  );
}

function UploadLine({ d, broken, moving, slow = false, fluid = false }: { d: string; broken: boolean; moving: boolean; slow?: boolean; fluid?: boolean }) {
  const reduce = useReducedMotionConfig();
  const flowing = moving && !broken && !reduce;
  return (
    <motion.path
      d={d}
      fill="none"
      stroke={broken ? RED : slow ? '#F5A623' : moving ? INK : '#C9CDD2'}
      strokeWidth={fluid ? 2 : 1.6}
      strokeLinecap="round"
      strokeDasharray="6 8"
      vectorEffect={fluid ? 'non-scaling-stroke' : undefined}
      animate={flowing ? { strokeDashoffset: [0, -32] } : { strokeDashoffset: 0 }}
      transition={flowing ? { duration: slow ? 3 : 0.8, repeat: Infinity, ease: 'linear' } : { duration: 0 }}
    />
  );
}

function ProjectBox({ phase, tracks, online, slow }: { phase: Phase; tracks: Tracks; online: boolean; slow: boolean }) {
  const done = phase === 'saved' && PEOPLE.every((p) => tracks.uploaded[p.id] >= tracks.elapsed - 0.01);
  return (
    <div className={`w-full rounded-[1.08em] border-2 border-black bg-white p-[1.08em] shadow-[0_4px_0_0_#000] md:col-span-2 md:mx-auto md:max-w-[420px] lg:mx-0 lg:max-w-none ${PLACED}`} style={at(450, 18, 300)} aria-live="polite">
      <p className="flex items-center justify-between font-semibold">
        Your project
        {done && <span className="grid h-[1.46em] w-[1.46em] place-items-center rounded-full bg-[#C7F000]"><Check className="h-[70%] w-[70%]" strokeWidth={3} /></span>}
      </p>
      <div className="mt-[0.62em] space-y-[0.54em]">
        {PEOPLE.map((p) => {
          const pct = tracks.elapsed > 0 ? Math.min(100, (tracks.uploaded[p.id] / tracks.elapsed) * 100) : 0;
          const paused = p.id === 'maya' && !online && phase === 'recording';
          return (
            <div key={p.id} className="grid grid-cols-[3.2em_minmax(0,1fr)_2.6em] items-center gap-[0.46em]">
              <span>{p.name}</span>
              <span className="h-[0.54em] min-h-[4px] overflow-hidden rounded-full bg-[#EEF0F2]">
                <span className="block h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${pct}%`, background: paused ? RED : INK }} />
              </span>
              <span className={`text-right tabular-nums ${paused ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`}>{Math.round(pct)}%</span>
            </div>
          );
        })}
      </div>
      <p className="mt-[0.54em] text-[#6B6F76]">
        {phase === 'idle' ? 'Waiting for the first take' : done ? 'Two complete tracks, no gaps' : !online && phase === 'recording' ? "Maya's upload paused" : slow && phase === 'recording' ? "Maya's upload is slower, it will catch up" : 'Receiving tracks'}
      </p>
    </div>
  );
}

/**
 * One participant as Cue shows them: a header naming the device and its
 * recording state, then the camera. When Maya drops, the problem stays on her
 * tile (frozen picture, Reconnecting pill) while her header keeps saying
 * Recording, because her device still is.
 */
function DeviceTile({ person, frozen, slow, phase, elapsed }: { person: Person; frozen: boolean; slow: boolean; phase: Phase; elapsed: number }) {
  const x = TILE_X[person.id];

  return (
    <div className={`overflow-hidden rounded-[1.08em] border-2 border-black bg-white shadow-[0_4px_0_0_#000] ${PLACED}`} style={at(x, 226, 480)}>
      <div className="flex items-center justify-between gap-2 px-[0.92em] py-[0.62em]">
        <span className="flex min-w-0 items-center gap-[0.46em] font-medium">
          <MonitorSmartphone className="h-[1.3em] w-[1.3em] shrink-0" strokeWidth={1.8} />
          <span className="truncate">{person.name}&apos;s device</span>
        </span>
        <StatusPill phase={phase} />
      </div>
      <div className="relative aspect-video bg-black" data-tile-media>
        <InViewVideo
          src={person.cam}
          poster={person.poster}
          paused={frozen}
          className={`h-full w-full object-cover transition-[filter] duration-500 motion-reduce:transition-none ${frozen ? 'blur-[2px] grayscale' : ''}`}
        />
        <AnimatePresence>
          {slow && (
            <motion.div key="slow" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0">
              <CompareSlider />
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {frozen && (
            <motion.span
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }}
              className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-[0.4em] rounded-full bg-black/80 px-[0.9em] py-[0.35em] text-white"
              role="status"
            >
              <WifiOff className="h-[1em] w-[1em]" /> Reconnecting
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <LocalCopy person={person} phase={phase} elapsed={elapsed} />
    </div>
  );
}

function StatusPill({ phase }: { phase: Phase }) {
  if (phase === 'saved') {
    return (
      <span className="flex shrink-0 items-center gap-[0.4em] rounded-full bg-[#C7F000] px-[0.7em] py-[0.2em] font-medium">
        <Check className="h-[1em] w-[1em]" strokeWidth={3} /> Saved
      </span>
    );
  }
  const rec = phase === 'recording';
  return (
    <span className={`flex shrink-0 items-center gap-[0.5em] rounded-full px-[0.7em] py-[0.2em] font-medium ${rec ? 'bg-[#FFECE8] text-[#C42A14]' : 'bg-[#EEF0F2] text-[#4A4E55]'}`}>
      <span className={`h-[0.5em] w-[0.5em] rounded-full ${rec ? 'animate-pulse bg-[#FF3B1F] motion-reduce:animate-none' : 'bg-[#9AA0A8]'}`} />
      {rec ? 'Recording' : 'Ready'}
    </span>
  );
}

/**
 * Before/after wipe over Maya's picture while her connection is slow
 * (the image-comparison slider pattern): left of the handle is what the call
 * shows Sam (blocky, choppy, dropping packets), right of it is what her own device records. Drag, tap anywhere,
 * or use the arrow keys.
 */
function CompareSlider() {
  const [pos, setPos] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const moveTo = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    setPos(Math.min(96, Math.max(4, ((clientX - r.left) / r.width) * 100)));
  };
  return (
    <div
      ref={box}
      className="absolute inset-0 cursor-ew-resize touch-none select-none"
      onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); moveTo(e.clientX); }}
      onPointerMove={(e) => { if (dragging.current) moveTo(e.clientX); }}
      onPointerUp={() => { dragging.current = false; }}
      onPointerCancel={() => { dragging.current = false; }}
    >
      <PoorConnectionCanvas clipRight={100 - pos} />
      <div className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 bg-white" style={{ left: `${pos}%` }} />
      <button
        type="button"
        role="slider"
        aria-label="Compare what the call shows with what Cue records"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pos)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') { e.preventDefault(); setPos((p) => Math.max(4, p - 5)); }
          if (e.key === 'ArrowRight') { e.preventDefault(); setPos((p) => Math.min(96, p + 5)); }
        }}
        className="absolute top-1/2 grid h-[3.2em] w-[3.2em] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-black bg-white text-black shadow-[0_4px_0_0_#000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        style={{ left: `${pos}%` }}
      >
        <ChevronsLeftRight className="h-[1.4em] w-[1.4em]" strokeWidth={2.4} />
      </button>
      <span className="pointer-events-none absolute left-[3%] top-[5%] flex items-center gap-[0.4em] rounded-full bg-black/80 px-[0.8em] py-[0.3em] text-white" role="status">
        <SignalLow className="h-[1em] w-[1em] text-[#F5A623]" /> Poor connection
      </span>
      {pos > 26 && (
        <span className="pointer-events-none absolute bottom-[5%] left-[3%] rounded-full bg-black/75 px-[0.8em] py-[0.25em] text-white"><span className="hidden sm:inline">What Sam sees</span><span className="sm:hidden">Call</span></span>
      )}
      {pos < 74 && (
        <span className="pointer-events-none absolute bottom-[5%] right-[3%] rounded-full border-2 border-black bg-[#C7F000] px-[0.8em] py-[0.15em] font-medium text-black"><span className="hidden sm:inline">What Cue records</span><span className="sm:hidden">Recorded</span></span>
      )}
    </div>
  );
}

/**
 * Tile footer: the copy on the person's own machine. It never stops while
 * they're recording, and it says so in words (ready, recording, saved), the
 * way the app's own take status does.
 */
function LocalCopy({ person, phase, elapsed }: { person: Person; phase: Phase; elapsed: number }) {
  const fill = phase === 'idle' ? 0 : phase === 'saved' ? 100 : Math.min(96, 8 + elapsed * 3);
  const saved = phase === 'saved';
  const live = phase !== 'idle' && !saved;
  const label = saved ? `Saved on ${person.device}` : live ? `Recording on ${person.device}` : `Ready to record on ${person.device}`;
  return (
    <div className="border-t-2 border-black px-[1.08em] py-[0.85em]">
      <div className="flex items-center gap-[0.62em]">
        {saved ? (
          <span className="grid h-[1.46em] w-[1.46em] shrink-0 place-items-center rounded-full border border-black bg-[#C7F000]"><Check className="h-[65%] w-[65%]" strokeWidth={3} /></span>
        ) : live ? (
          <span className="h-[0.85em] w-[0.85em] shrink-0 animate-pulse rounded-full bg-[#FF3B1F] motion-reduce:animate-none" aria-hidden="true" />
        ) : (
          <HardDrive className="h-[1.46em] w-[1.46em] shrink-0" strokeWidth={2} aria-hidden="true" />
        )}
        <span className="min-w-0 flex-1 font-medium leading-snug lg:truncate">{label}</span>
        <span className="shrink-0 rounded-full border border-black px-[0.7em] py-[0.1em] font-semibold tabular-nums">{timecode(elapsed)}</span>
      </div>
      <span className="mt-[0.7em] block h-[0.7em] min-h-[6px] overflow-hidden rounded-full border border-black bg-white">
        <span className="block h-full rounded-full bg-[#C7F000] transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${fill}%` }} />
      </span>
    </div>
  );
}
