'use client';

import { useEffect, useRef } from 'react';
import { autoLayout } from '@/lib/stage/layout';
import { cropBox, placePeople, type Layer, type Scene, type StagePerson } from '@/lib/stage/scene';

/**
 * Draws a scene's layers bottom to top, each with its own transform, crop,
 * opacity and corner radius (OBS-style; docs/setups/06). Used by the stream
 * renderer and the editor. In `edit` mode empty slots show what they are for
 * ("Host", "Screen share"); live, an empty slot is simply transparent.
 */

export type StageMode = 'live' | 'edit';

function Video({ stream, src, fit, loop = true, muted = true }: { stream?: MediaStream | null; src?: string; fit: string; loop?: boolean; muted?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { const el = ref.current; if (el && stream && el.srcObject !== stream) el.srcObject = stream; }, [stream]);
  return <video ref={ref} src={src} autoPlay muted={muted} loop={loop} playsInline className="h-full w-full" style={{ objectFit: fit as 'cover' }} />;
}

const Placeholder = ({ label }: { label: string }) => (
  <div className="grid h-full w-full place-items-center border-2 border-dashed border-white/40 bg-white/[0.06] text-white/80" style={{ fontSize: '1.2cqw' }}>{label}</div>
);

function NameTag({ name, accent, scale }: { name: string; accent: string; scale: number }) {
  return (
    <span className="absolute flex items-center" style={{ left: '3%', bottom: '5%', gap: '0.4cqw', padding: '0.35cqw 0.8cqw', borderRadius: '0.5cqw', background: 'rgba(11,10,10,0.72)', color: '#fff', fontSize: `${Math.max(0.9, scale * 0.028)}cqw`, fontWeight: 600, whiteSpace: 'nowrap' }}>
      <span style={{ width: '0.3cqw', alignSelf: 'stretch', background: accent, borderRadius: '0.2cqw' }} />{name}
    </span>
  );
}

function PersonView({ p, accent, nameTag, scale }: { p: StagePerson; accent: string; nameTag: boolean; scale: number }) {
  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: '#2B2E33', boxShadow: p.speaking ? `inset 0 0 0 0.25cqw ${accent}` : 'none' }}>
      {p.stream && p.cameraOn
        ? <Video stream={p.stream} fit="cover" />
        : <div className="grid h-full w-full place-items-center"><span className="grid aspect-square w-[22%] place-items-center rounded-full font-semibold" style={{ background: accent, color: '#0B0A0A', fontSize: `${scale * 0.09}cqw` }}>{p.name.charAt(0).toUpperCase()}</span></div>}
      {nameTag && <NameTag name={p.name} accent={accent} scale={scale} />}
    </div>
  );
}

const BIND_LABEL = (bind: string) => (bind === 'host' ? 'Host' : bind === 'speaker' ? 'Active speaker' : bind.startsWith('guest-') ? `Guest ${bind.slice(6)}` : 'Person');

interface Ctx { people: Map<string, StagePerson[]>; screen: MediaStream | null; mode: StageMode; accent: string; asset: (src: string) => string }

function LayerContent({ layer, ctx }: { layer: Layer; ctx: Ctx }) {
  const p = layer.props;
  switch (layer.type) {
    case 'color': return <div className="h-full w-full" style={{ background: String(p.color) }} />;
    // eslint-disable-next-line @next/next/no-img-element -- the renderer must draw the creator's exact file (also inside egress), not an optimised proxy
    case 'image': return p.src ? <img src={ctx.asset(String(p.src))} alt="" className="h-full w-full" style={{ objectFit: String(p.fit) as 'contain' }} /> : ctx.mode === 'edit' ? <Placeholder label="Image: choose a file" /> : null;
    case 'video': return p.src ? <Video src={ctx.asset(String(p.src))} fit={String(p.fit)} loop={Boolean(p.loop)} muted={Boolean(p.muted)} /> : ctx.mode === 'edit' ? <Placeholder label="Video: choose a file" /> : null;
    case 'text': return (
      <div className="flex h-full w-full items-center" style={{ background: String(p.background), color: String(p.color), fontSize: `${Number(p.size)}cqw`, fontWeight: Number(p.weight), justifyContent: p.align === 'center' ? 'center' : p.align === 'right' ? 'flex-end' : 'flex-start', textAlign: p.align as 'left', padding: '0 1cqw', lineHeight: 1.15 }}>{String(p.text)}</div>
    );
    case 'screen': return ctx.screen ? <div className="h-full w-full bg-black"><Video stream={ctx.screen} fit={String(p.fit)} /></div> : ctx.mode === 'edit' ? <Placeholder label="Screen share" /> : null;
    case 'person': {
      const who = ctx.people.get(layer.id)?.[0];
      return who ? <PersonView p={who} accent={ctx.accent} nameTag={Boolean(p.nameTag)} scale={layer.w} /> : ctx.mode === 'edit' ? <Placeholder label={BIND_LABEL(String(p.bind))} /> : null;
    }
    case 'grid': {
      const list = ctx.people.get(layer.id) ?? [];
      if (list.length === 0) return ctx.mode === 'edit' ? <Placeholder label="Everyone on stage" /> : null;
      const rects = autoLayout(list.length, false).people;
      return (
        <div className="relative h-full w-full">
          {list.map((person, i) => (
            <div key={person.key} className="absolute overflow-hidden" style={{ left: `${rects[i].x}%`, top: `${rects[i].y}%`, width: `${rects[i].w}%`, height: `${rects[i].h}%`, borderRadius: '1cqw' }}>
              <PersonView p={person} accent={ctx.accent} nameTag={Boolean(p.nameTags)} scale={(layer.w * rects[i].w) / 100} />
            </div>
          ))}
        </div>
      );
    }
  }
}

export function LayerStage({ scene, people, screen, mode, accent, asset }: { scene: Scene; people: StagePerson[]; screen: MediaStream | null; mode: StageMode; accent: string; asset: (src: string) => string }) {
  const ctx: Ctx = { people: placePeople(scene, people), screen, mode, accent, asset };
  return (
    <>
      {scene.layers.filter((l) => l.visible).map((layer) => (
        <div key={layer.id} data-layer={layer.id} className="absolute overflow-hidden" style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.w}%`, height: `${layer.h}%`, transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined, opacity: layer.opacity, borderRadius: `${layer.radius / 19.2}cqw` }}>
          <div className="absolute" style={cropBox(layer.crop)}><LayerContent layer={layer} ctx={ctx} /></div>
        </div>
      ))}
    </>
  );
}
