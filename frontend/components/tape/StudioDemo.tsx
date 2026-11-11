'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Check, HardDrive, MonitorSmartphone, Square, WifiOff, Wifi } from 'lucide-react';
import { INK, LIME, RED } from './art-kit';
import { timecode } from './episode';
import { InViewVideo } from './InViewVideo';
import { PEOPLE, useStudio, type Person, type Phase, type Tracks } from './useStudio';

/**
 * The playable studio, drawn in the landing's line style around real cameras.
 * Two device tiles, each recording its own person locally, each streaming its file
 * up to the project. Cutting Maya's Wi-Fi breaks HER line and freezes HER tile
 * (Discord/FaceTime pattern: the problem lives on the affected person, never
 * over the room), while her local recording keeps counting. Reconnecting lets
 * the upload catch up. This is what Cue's segmented recorder actually does.
 *
 * Geometry is a 1200x660 drawing; HTML pieces are placed in % of it so the
 * scene scales as one picture. Text scales with the container (cqw).
 */

const W = 1200;
const H = 640;
const at = (x: number, y: number, w?: number) => ({
  left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, ...(w ? { width: `${(w / W) * 100}%` } : {}),
});
const TILE_X: Record<Person['id'], number> = { maya: 60, sam: 660 };
const SCENE_TEXT = 'text-[clamp(9px,1.3cqw,15px)]';

export function StudioDemo() {
  const { phase, online, tracks, record, stop, toggleWifi } = useStudio();
  const recording = phase === 'recording';

  return (
    <div>
      <div className="relative w-full [container-type:inline-size]" style={{ aspectRatio: `${W} / ${H}` }}>
        <SceneLines phase={phase} online={online} />
        <ProjectBox phase={phase} tracks={tracks} online={online} />
        {PEOPLE.map((p) => (
          <DeviceTile key={p.id} person={p} phase={phase} elapsed={tracks.elapsed} frozen={p.id === 'maya' && !online && recording} />
        ))}
      </div>
      <ControlDock phase={phase} online={online} tracks={tracks} record={record} stop={stop} toggleWifi={toggleWifi} />
    </div>
  );
}

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

/**
 * Recording controls as one floating bar (Riverside / Zoom pattern): the
 * transport, the running clock and the one thing to try, together. Wi-Fi is
 * a switch because it is a state, not an action; the line under the bar says
 * what to do next and confirms what happened.
 */
function ControlDock({ phase, online, tracks, record, stop, toggleWifi }: {
  phase: Phase; online: boolean; tracks: Tracks; record: () => void; stop: () => void; toggleWifi: () => void;
}) {
  const recording = phase === 'recording';
  const done = phase === 'saved' && PEOPLE.every((p) => tracks.uploaded[p.id] >= tracks.elapsed - 0.01);
  const hint = phase === 'idle' ? "Press Record, then switch off Maya's Wi-Fi."
    : recording && online ? "Now switch off Maya's Wi-Fi and watch her track."
    : recording ? 'Her call dropped. Her device is still recording.'
    : done ? 'Both tracks are in your project, complete.' : 'Stopped. Finishing the uploads.';
  return (
    <div className="mt-8 flex flex-col items-center gap-3">
      <div className="flex max-w-full items-center gap-1 rounded-full border border-[#E3E5E8] bg-white p-1.5 shadow-[0_14px_34px_-16px_rgba(0,0,0,0.28)]">
        {recording ? (
          <button type="button" onClick={stop} className={`flex items-center gap-2 rounded-full bg-black px-4 py-2.5 sm:px-5 text-[15px] font-medium text-white ${FOCUS}`}>
            <Square size={12} className="fill-current" /> Stop
          </button>
        ) : (
          <button type="button" onClick={record} className={`flex items-center gap-2 rounded-full bg-[#FF3B1F] px-4 py-2.5 sm:px-5 text-[15px] font-medium text-white transition-colors hover:bg-[#E5321A] ${FOCUS}`}>
            <span className="h-2.5 w-2.5 rounded-full bg-white" /> {phase === 'saved' ? 'Record again' : 'Record'}
          </button>
        )}
        <span className="flex items-center gap-2 px-2 text-[15px] font-medium tabular-nums sm:px-4">
          <span className={`h-2 w-2 rounded-full ${recording ? 'animate-pulse bg-[#FF3B1F]' : 'bg-[#C9CDD2]'}`} />
          {timecode(tracks.elapsed)}
        </span>
        <span className="h-7 w-px bg-[#E3E5E8]" />
        <button
          type="button"
          role="switch"
          aria-checked={online}
          aria-label="Maya's Wi-Fi"
          onClick={toggleWifi}
          disabled={!recording}
          className={`flex items-center gap-2.5 rounded-full py-2 pl-3 pr-2 text-[15px] font-medium disabled:cursor-not-allowed disabled:text-[#9AA0A8] sm:pl-4 ${FOCUS}`}
        >
          {online ? <Wifi size={16} /> : <WifiOff size={16} className="text-[#FF3B1F]" />}
          <span className="whitespace-nowrap"><span className="hidden sm:inline">Maya&apos;s </span>Wi-Fi</span>
          <span className="relative h-6 w-10 shrink-0 rounded-full transition-colors" style={{ background: !recording ? '#E3E5E8' : online ? INK : RED }}>
            <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${online ? 'translate-x-4' : ''}`} />
          </span>
        </button>
      </div>
      <p className="text-center text-[14px] text-[#6B6F76]" aria-live="polite">{hint}</p>
    </div>
  );
}

/** The upload lines from each device to the project, behind the HTML pieces. */
function SceneLines({ phase, online }: { phase: Phase; online: boolean }) {
  const moving = phase !== 'idle';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full" aria-hidden>
      <UploadLine d="M300 226 C 300 186, 520 214, 520 172" broken={!online && phase === 'recording'} moving={moving} />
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

function UploadLine({ d, broken, moving }: { d: string; broken: boolean; moving: boolean }) {
  return (
    <motion.path
      d={d}
      fill="none"
      stroke={broken ? RED : moving ? INK : '#C9CDD2'}
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeDasharray="6 8"
      animate={moving && !broken ? { strokeDashoffset: [0, -32] } : { strokeDashoffset: 0 }}
      transition={moving && !broken ? { duration: 0.8, repeat: Infinity, ease: 'linear' } : { duration: 0 }}
    />
  );
}

function ProjectBox({ phase, tracks, online }: { phase: Phase; tracks: Tracks; online: boolean }) {
  const done = phase === 'saved' && PEOPLE.every((p) => tracks.uploaded[p.id] >= tracks.elapsed - 0.01);
  return (
    <div className={`absolute rounded-[1.4cqw] border border-[#E3E5E8] bg-white p-[1.4cqw] shadow-[0_24px_50px_-28px_rgba(0,0,0,0.4)] ${SCENE_TEXT}`} style={at(450, 18, 300)} aria-live="polite">
      <p className="flex items-center justify-between font-semibold">
        Your project
        {done && <span className="grid h-[1.9cqw] w-[1.9cqw] place-items-center rounded-full bg-[#C7F000]"><Check className="h-[70%] w-[70%]" strokeWidth={3} /></span>}
      </p>
      <div className="mt-[0.8cqw] space-y-[0.7cqw]">
        {PEOPLE.map((p) => {
          const pct = tracks.elapsed > 0 ? Math.min(100, (tracks.uploaded[p.id] / tracks.elapsed) * 100) : 0;
          const paused = p.id === 'maya' && !online && phase === 'recording';
          return (
            <div key={p.id} className="grid grid-cols-[3.2em_minmax(0,1fr)_2.6em] items-center gap-[0.6cqw]">
              <span>{p.name}</span>
              <span className="h-[0.7cqw] min-h-[4px] overflow-hidden rounded-full bg-[#EEF0F2]">
                <span className="block h-full rounded-full transition-[width] duration-200" style={{ width: `${pct}%`, background: paused ? RED : INK }} />
              </span>
              <span className={`text-right tabular-nums ${paused ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`}>{Math.round(pct)}%</span>
            </div>
          );
        })}
      </div>
      <p className="mt-[0.7cqw] hidden text-[#6B6F76] sm:block">
        {phase === 'idle' ? 'Waiting for the first take' : done ? 'Two complete tracks, no gaps' : !online && phase === 'recording' ? "Maya's upload paused" : 'Receiving tracks'}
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
function DeviceTile({ person, frozen, phase, elapsed }: { person: Person; frozen: boolean; phase: Phase; elapsed: number }) {
  const x = TILE_X[person.id];

  return (
    <div className={`absolute overflow-hidden rounded-[1.4cqw] border border-[#E3E5E8] bg-white shadow-[0_24px_50px_-28px_rgba(0,0,0,0.4)] ${SCENE_TEXT}`} style={at(x, 226, 480)}>
      <div className="flex items-center justify-between gap-2 px-[1.2cqw] py-[0.8cqw]">
        <span className="flex min-w-0 items-center gap-[0.6cqw] font-medium">
          <MonitorSmartphone className="h-[1.3em] w-[1.3em] shrink-0" strokeWidth={1.8} />
          <span className="truncate">{person.name}&apos;s device</span>
        </span>
        <StatusPill phase={phase} />
      </div>
      <div className="relative aspect-video bg-black">
        <InViewVideo
          src={person.cam}
          poster={person.poster}
          paused={frozen}
          className={`h-full w-full object-cover transition-[filter] duration-500 ${frozen ? 'blur-[2px] grayscale' : ''}`}
        />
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
    <span className={`flex shrink-0 items-center gap-[0.5em] rounded-full px-[0.7em] py-[0.2em] font-medium ${rec ? 'bg-[#FFECE8] text-[#C42A14]' : 'bg-[#EEF0F2] text-[#6B6F76]'}`}>
      <span className={`h-[0.5em] w-[0.5em] rounded-full ${rec ? 'animate-pulse bg-[#FF3B1F]' : 'bg-[#9AA0A8]'}`} />
      {rec ? 'Recording' : 'Ready'}
    </span>
  );
}

/** Tile footer: the copy on the person's own machine. It never stops while they're recording. */
function LocalCopy({ person, phase, elapsed }: { person: Person; phase: Phase; elapsed: number }) {
  const fill = phase === 'idle' ? 0 : phase === 'saved' ? 100 : Math.min(96, 8 + elapsed * 3);
  return (
    <div className="flex items-center gap-[0.9cqw] px-[1.2cqw] py-[0.9cqw]">
      <span className="grid h-[2.4cqw] w-[2.4cqw] shrink-0 place-items-center rounded-[0.6cqw]" style={{ background: phase === 'idle' ? '#EEF0F2' : LIME }}>
        <HardDrive className="h-[60%] w-[60%]" strokeWidth={2} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex justify-between gap-2">
          <span className="truncate">Saved on {person.device}</span>
          <span className="font-medium tabular-nums">{timecode(elapsed)}</span>
        </p>
        <span className="mt-[0.4cqw] block h-[0.5cqw] min-h-[3px] overflow-hidden rounded-full bg-[#EEF0F2]">
          <span className="block h-full rounded-full bg-black transition-[width] duration-200" style={{ width: `${fill}%` }} />
        </span>
      </div>
    </div>
  );
}
