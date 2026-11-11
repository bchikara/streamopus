'use client';

import { Volume2, VolumeX } from 'lucide-react';
import type { Layer, Scene } from '@/lib/stage/scene';
import { kindOf } from './sources';
import { useLevel } from './useLevel';

/**
 * Audio mixer (Streamlabs and OBS): one channel per source with sound in this
 * scene, each with a live meter where the editor can hear it, a volume fader
 * and mute. Call audio from people on stage is always mixed in.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export const hasSound = (l: Layer) => l.type === 'audio' || l.type === 'desktop' || l.type === 'video' || (l.type === 'display' && Boolean(l.props.audio)) || (l.type === 'camera' && Boolean(l.props.audioDeviceId));

function Meter({ stream }: { stream: MediaStream | null }) {
  const level = useLevel(stream);
  if (level === null) return <div className="h-1.5 w-full rounded-full bg-[#E7E9EC]" title="No live signal in the editor" />;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E7E9EC]" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)} aria-label="Level">
      <div className="h-full rounded-full transition-[width] duration-75" style={{ width: `${level * 100}%`, background: level > 0.9 ? '#FF3B1F' : level > 0.75 ? '#F5B400' : '#7FB800' }} />
    </div>
  );
}

const db = (v: number) => (v <= 0.001 ? '-inf dB' : `${(20 * Math.log10(v)).toFixed(1)} dB`);

function Channel({ l, stream, preview, commit }: { l: Layer; stream: MediaStream | null; preview: (p: Partial<Layer>) => void; commit: (p: Partial<Layer>) => void }) {
  const { Icon } = kindOf(l);
  const muted = Boolean(l.muted) || (l.type === 'video' && Boolean(l.props.muted));
  const vol = l.volume ?? 1;
  return (
    <li className="space-y-1 rounded-[10px] px-2 py-1.5 hover:bg-white">
      <div className="flex items-center gap-1.5"><Icon size={13} className="shrink-0 text-[#6B6F76]" /><span className="min-w-0 flex-1 truncate text-[13px] font-medium">{l.name}</span><span className="text-[12px] tabular-nums text-[#6B6F76]">{muted ? 'Muted' : db(vol)}</span></div>
      <Meter stream={muted ? null : stream} />
      <div className="flex items-center gap-1.5">
        <input type="range" min={0} max={100} value={Math.round(vol * 100)} aria-label={`${l.name} volume`} onChange={(e) => preview({ volume: Number(e.target.value) / 100 })} onPointerUp={() => commit({})} onKeyUp={() => commit({})} className="w-full accent-black" />
        <button type="button" aria-label={muted ? `Unmute ${l.name}` : `Mute ${l.name}`} aria-pressed={muted} onClick={() => commit(muted ? { muted: false, ...(l.type === 'video' ? { props: { muted: false } } : {}) } : { muted: true })} className={`grid h-7 w-7 shrink-0 place-items-center rounded-[8px] ${muted ? 'bg-[#FFF1EE] text-[#C42A14]' : 'hover:bg-[#F1F2F4]'} ${FOCUS}`}>{muted ? <VolumeX size={14} /> : <Volume2 size={14} />}</button>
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
        {channels.length === 0 ? <p className="px-2 text-[12px] text-[#6B6F76]">No other sound in this scene yet. Add game or desktop audio, a mic, a capture card or a video.</p>
          : <ul className="space-y-0.5">{channels.map((l) => <Channel key={l.id} l={l} stream={streamOf(l)} preview={(p) => preview(l.id, p)} commit={(p) => commit(l.id, p)} />)}</ul>}
      </div>
    </section>
  );
}
