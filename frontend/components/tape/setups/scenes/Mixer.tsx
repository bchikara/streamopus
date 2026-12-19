'use client';

import { Volume2, VolumeX } from 'lucide-react';
import type { Layer, Scene } from '@/lib/stage/scene';
import { kindOf } from './sources';
import { FLOOR_DB, useLevel, type Levels } from './useLevel';

/**
 * Audio mixer (Streamlabs and OBS): one channel per source with sound in this
 * scene, each with a live meter where the editor can hear it, a volume fader
 * and mute. Call audio from people on stage is always mixed in.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export const hasSound = (l: Layer) => l.type === 'audio' || l.type === 'desktop' || l.type === 'video' || (l.type === 'display' && Boolean(l.props.audio)) || (l.type === 'camera' && Boolean(l.props.audioDeviceId));

const TICKS = [-60, -45, -30, -20, -10, -5, 0];
/** Position on the meter, 0 to 100, of a dB value (linear in dB, like OBS). */
const pos = (db: number) => Math.max(0, Math.min(100, ((db - FLOOR_DB) / -FLOOR_DB) * 100));
/** OBS zones: green to -20 dB, yellow to -9 dB, red above. */
const ZONES = `linear-gradient(to right, #6BBF00 0%, #6BBF00 ${pos(-20)}%, #F5B400 ${pos(-20)}%, #F5B400 ${pos(-9)}%, #FF3B1F ${pos(-9)}%, #FF3B1F 100%)`;

function Bar({ peak, hold }: { peak: number; hold: number }) {
  return (
    <div className="relative h-[6px] w-full overflow-hidden rounded-[2px] bg-[#E2E5E9]">
      <div className="absolute inset-0 opacity-25" style={{ background: ZONES }} />
      <div className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${pos(peak)}%` }}><div className="h-full" style={{ width: `${100 / Math.max(0.01, pos(peak) / 100)}%`, background: ZONES }} /></div>
      {hold > FLOOR_DB && <div className="absolute inset-y-0 w-[2px] bg-[#0A0A0A]" style={{ left: `calc(${pos(hold)}% - 1px)` }} />}
    </div>
  );
}

/** OBS-style meter after the fader: one bar per channel, dB scale underneath. */
function Meter({ levels, gainDb }: { levels: Levels | null; gainDb: number }) {
  const post = (db: number) => (db <= FLOOR_DB ? FLOOR_DB : Math.max(FLOOR_DB, db + gainDb));
  const channels = levels ? levels.channels : [{ peak: FLOOR_DB, hold: FLOOR_DB }];
  return (
    <div title={levels ? undefined : 'No live signal in the editor. It shows when the device is connected and allowed.'}>
      <div className="space-y-[2px]" role="meter" aria-label="Level" aria-valuemin={FLOOR_DB} aria-valuemax={0} aria-valuenow={levels ? Math.round(post(levels.now)) : FLOOR_DB}>
        {channels.map((c, i) => <Bar key={i} peak={post(c.peak)} hold={post(c.hold)} />)}
      </div>
      <div className="relative mt-0.5 h-3 text-[9px] tabular-nums text-[#6B6F76]">
        {TICKS.map((t) => <span key={t} className="absolute -translate-x-1/2" style={{ left: `${pos(t)}%`, transform: t === 0 ? 'translateX(-100%)' : t === FLOOR_DB ? 'none' : undefined }}>{t}</span>)}
      </div>
    </div>
  );
}

/** Fader in dB (OBS): -inf at the bottom, 0 dB at the top. */
const volToDb = (v: number) => (v <= 0.001 ? -Infinity : 20 * Math.log10(v));
const dbToVol = (db: number) => (db <= FLOOR_DB ? 0 : 10 ** (db / 20));
const fmtDb = (db: number) => (db === -Infinity ? '-inf dB' : `${db.toFixed(1)} dB`);

/** A hidden source is off: no sound in the stream or the recording (app/egress skips it too). */
function HiddenChannel({ l }: { l: Layer }) {
  const { Icon } = kindOf(l);
  return (
    <li className="flex items-center gap-1.5 rounded-[10px] px-2 py-2 text-[#6B6F76]">
      <Icon size={13} className="shrink-0" aria-hidden /><span className="min-w-0 flex-1 truncate text-[13px] font-medium">{l.name}</span>
      <span className="inline-flex items-center gap-1 text-[12px]"><VolumeX size={13} aria-hidden /> Hidden, not heard</span>
    </li>
  );
}

function Channel({ l, stream, preview, commit }: { l: Layer; stream: MediaStream | null; preview: (p: Partial<Layer>) => void; commit: (p: Partial<Layer>) => void }) {
  const { Icon } = kindOf(l);
  const muted = Boolean(l.muted) || (l.type === 'video' && Boolean(l.props.muted));
  const faderDb = volToDb(l.volume ?? 1);
  const levels = useLevel(muted ? null : stream);
  const gain = faderDb === -Infinity ? -200 : faderDb;
  const level = !levels || muted || levels.now <= FLOOR_DB || faderDb === -Infinity ? '-inf' : Math.min(0, Math.max(FLOOR_DB, levels.now + gain)).toFixed(1);
  return (
    <li className="space-y-1 rounded-[10px] px-2 py-1.5 hover:bg-white">
      <div className="flex items-center gap-1.5">
        <Icon size={13} className="shrink-0 text-[#6B6F76]" aria-hidden /><span className="min-w-0 flex-1 truncate text-[13px] font-medium">{l.name}</span>
        <span className="w-[62px] text-right text-[12px] tabular-nums text-[#6B6F76]" title="Fader">{muted ? 'Muted' : fmtDb(faderDb)}</span>
      </div>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1"><Meter levels={levels} gainDb={gain} /></div>
        <span className="w-[48px] text-right text-[11px] tabular-nums text-[#4A4E55]" title="Level now">{level}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <input type="range" min={FLOOR_DB} max={0} step={0.1} value={faderDb === -Infinity ? FLOOR_DB : faderDb} aria-label={`${l.name} volume in dB`} aria-valuetext={fmtDb(faderDb)}
          onChange={(e) => preview({ volume: dbToVol(Number(e.target.value)) })} onPointerUp={() => commit({})} onKeyUp={() => commit({})} onDoubleClick={() => commit({ volume: 1 })} className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#D5D8DC] outline-none focus-visible:ring-2 focus-visible:ring-black [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-black [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-black" />
        <button type="button" aria-label={muted ? `Unmute ${l.name}` : `Mute ${l.name}`} aria-pressed={muted} onClick={() => commit(muted ? { muted: false, ...(l.type === 'video' ? { props: { muted: false } } : {}) } : { muted: true })} className={`grid h-7 w-7 shrink-0 place-items-center rounded-[8px] ${muted ? 'bg-[#FFF1EE] text-[#C42A14]' : 'hover:bg-[#F1F2F4]'} ${FOCUS}`}>{muted ? <VolumeX size={14} aria-hidden /> : <Volume2 size={14} aria-hidden />}</button>
      </div>
    </li>
  );
}

export function Mixer({ scene, streamOf, preview, commit }: { scene: Scene; streamOf: (l: Layer) => MediaStream | null; preview: (id: string, p: Partial<Layer>) => void; commit: (id: string, p: Partial<Layer>) => void }) {
  const channels = scene.layers.filter(hasSound);
  return (
    <section aria-label="Audio mixer" className="flex h-full min-h-0 flex-col">
      <h3 className="mb-1.5 text-[13px] font-semibold">Mixer</h3>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <p className="mb-1.5 px-2 text-[12px] text-[#6B6F76]">Everyone’s mic on stage is always in the mix.</p>
        {channels.length === 0 ? <p className="px-2 text-[12px] text-[#6B6F76]">No other sound in this scene yet. Add game or desktop audio, a mic, a capture card, a video or a sound file.</p>
          : <ul className="space-y-0.5">{channels.map((l) => (l.visible
            ? <Channel key={l.id} l={l} stream={streamOf(l)} preview={(p) => preview(l.id, p)} commit={(p) => commit(l.id, p)} />
            : <HiddenChannel key={l.id} l={l} />))}</ul>}
      </div>
    </section>
  );
}
