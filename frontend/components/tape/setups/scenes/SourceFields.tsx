'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '@/lib/api-config';
import type { Layer, Scene } from '@/lib/stage/scene';
import { EMBED_LABEL, parseEmbed } from '@/lib/stage/embed';
import { WidgetFields } from './WidgetFields';
import { AlertFields } from './AlertFields';
import { IMAGE_ACCEPT, MediaFields, SlideshowFields } from './MediaFields';
import { ColorField } from './ColorField';
import { FONTS } from '@/lib/stage/brand';
import { assetForScene } from '@/lib/assets/api';
import { FromLibrary } from '@/components/tape/library/assets/FromLibrary';
import { CHECKBOX } from '@/components/tape/ui';

/** The settings that belong to one kind of source (OBS's Properties dialog). */

export const FIELD = 'w-full rounded-[10px] border-[1.5px] border-black bg-white px-2 py-1.5 text-[13px] tabular-nums outline-none focus-visible:shadow-[0_0_0_3px_#C7F000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-black';
export const LABEL = 'block text-[12px] text-[#6B6F76]';
export const CHECK = 'flex items-center gap-2 text-[13px]';
export const BTN = 'w-full rounded-full border-[1.5px] border-black px-3 py-1.5 text-[13px] font-medium hover:bg-black hover:text-white disabled:opacity-40';

export type Edit = (patch: Partial<Layer>) => void;

export type Want = 'image' | 'video' | 'sound';
const MB = 1024 * 1024;
const LIMIT: Record<Want, { bytes: number; text: string }> = {
  image: { bytes: 8 * MB, text: 'Images can be up to 8 MB.' },
  video: { bytes: 100 * MB, text: 'Videos can be up to 100 MB. Shorten it or export it at a lower quality.' },
  sound: { bytes: 100 * MB, text: 'Sound files can be up to 100 MB.' },
};

/** Sends one file to the server, which decides by its content what it is; refusals come back in plain words. */
export async function sendFile(path: string, file: File, want?: Want | 'model'): Promise<Record<string, unknown>> {
  const form = new FormData();
  if (want) form.append('want', want);
  form.append('file', file);
  const token = localStorage.getItem('token');
  const r = await fetch(`${API_BASE_URL}${path}`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form }).catch(() => null);
  if (!r) throw new Error('Could not reach Cue. Check your connection and try again.');
  const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new Error(typeof d.message === 'string' ? d.message : 'Upload failed. Try again.');
  return d;
}

async function upload(file: File, want: Want): Promise<string> {
  // Say no before sending 100 MB that would be refused anyway.
  if (file.size > LIMIT[want].bytes) throw new Error(LIMIT[want].text);
  const d = await sendFile('/api/setups/assets', file, want);
  if (typeof d.url !== 'string') throw new Error('Upload failed. Try again.');
  return d.url;
}

export function FilePick({ accept, multiple, label, want, onFiles }: { accept: string; multiple?: boolean; label: string; want: Want; onFiles: (urls: string[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<string | null>(null);
  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setState('Uploading…');
    try { onFiles(await Promise.all(Array.from(files).map((f) => upload(f, want)))); setState(null); } catch (e) { setState(e instanceof Error ? e.message : 'Upload failed. Try again.'); }
    if (input.current) input.current.value = '';
  };
  return (
    <div>
      <input ref={input} type="file" accept={accept} multiple={multiple} className="sr-only" aria-label={label} onChange={(e) => void pick(e.target.files)} />
      <button type="button" onClick={() => input.current?.click()} className={BTN}>{label}</button>
      {/* Uploads above land in the asset library too; this reuses one (services/assets/ on the server). */}
      <div className="mt-1.5"><FromLibrary want={want} use={async (a) => { const r = await assetForScene(a.id); if (!r.ok) return r.message; onFiles([r.value]); return null; }} /></div>
      {state && <p role="status" className="mt-1 text-[12px] text-[#4A4E55]">{state}</p>}
    </div>
  );
}

type DeviceState = 'ready' | 'ask' | 'blocked' | 'none' | 'unsupported';

/**
 * Cameras or microphones on this computer. Browsers hide their names until the
 * site may use them, so the first step is asking; a refusal is explained with
 * how to undo it, never left as a button that does nothing.
 */
function useDevices(kind: 'videoinput' | 'audioinput') {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  const [state, setState] = useState<DeviceState>('ask');
  const refresh = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) { setState('unsupported'); return; }
    const all = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === kind);
    // "default" and "communications" are aliases of a real device on Chrome and Windows.
    const real = all.filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
    setList(real.length ? real : all);
    setState((cur) => (all.some((d) => d.label) ? (all.length ? 'ready' : 'none') : cur === 'blocked' ? 'blocked' : all.length ? 'ask' : 'none'));
  }, [kind]);
  useEffect(() => {
    void refresh();
    navigator.mediaDevices?.addEventListener('devicechange', refresh);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', refresh);
  }, [refresh]);
  const allow = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia(kind === 'videoinput' ? { video: true } : { audio: true });
      s.getTracks().forEach((t) => t.stop());
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      setState(name === 'NotFoundError' || name === 'OverconstrainedError' ? 'none' : 'blocked');
      return;
    }
    await refresh();
  };
  return { list, state, allow };
}

const NOTE = 'rounded-[8px] bg-[#FFF6E5] p-2 text-[12px] leading-snug text-[#5C4100]';

function DevicePick({ kind, value, label, onPick, optional }: {
  kind: 'videoinput' | 'audioinput'; value: string; label: string; onPick: (id: string, name: string) => void; optional?: string;
}) {
  const { list, state, allow } = useDevices(kind);
  const word = kind === 'videoinput' ? 'camera' : 'microphone';
  if (state === 'unsupported') return <p className={NOTE}>This browser can’t use devices here. Open Cue in Chrome, Edge or Safari over https.</p>;
  if (state === 'ask') return <button type="button" onClick={() => void allow()} className={BTN}>Allow {word} access to see your devices</button>;
  if (state === 'blocked') return (
    <div className="space-y-1.5">
      <p className={NOTE}>Your browser is blocking the {word} for Cue. Click the icon left of the address bar, set {kind === 'videoinput' ? 'Camera' : 'Microphone'} to Allow, then try again. On a Mac also check System Settings, Privacy and Security.</p>
      <button type="button" onClick={() => void allow()} className={BTN}>Try again</button>
    </div>
  );
  if (state === 'none') return <p className={NOTE}>No {kind === 'videoinput' ? 'camera or capture card' : 'microphone or audio input'} is connected. Plug one in and it appears here.</p>;
  const missing = value && !list.some((d) => d.deviceId === value);
  return (
    <label className={LABEL}>{label}
      <select value={missing ? '' : value} onChange={(e) => { const d = list.find((x) => x.deviceId === e.target.value); onPick(e.target.value, d?.label ?? ''); }} className={`${FIELD} mt-0.5`}>
        <option value="">{optional ?? `Choose a ${word}`}</option>
        {list.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || `${word} ${d.deviceId.slice(0, 6)}`}</option>)}
      </select>
      {missing && <span className="mt-1 block text-[12px] text-[#C42A14]">The saved device isn’t connected. Pick one again.</span>}
    </label>
  );
}

function CaptureTest({ kind, onTest }: { kind: 'display' | 'desktop'; onTest: (k: 'display' | 'desktop') => Promise<string | null> }) {
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <button type="button" onClick={() => void onTest(kind).then(setMsg)} className={BTN}>{kind === 'display' ? 'Preview it here' : 'Test the sound here'}</button>
      {msg && <p role="status" className={NOTE}>{msg}</p>}
    </>
  );
}

const PRESETS: Array<{ id: string; label: string; hint: string }> = [
  { id: 'auto', label: 'Auto grid', hint: 'Biggest faces for any number of people' },
  { id: 'spotlight', label: 'Spotlight', hint: 'Whoever speaks large, the rest beside' },
  { id: 'row', label: 'Row', hint: 'Everyone side by side in one row' },
  { id: 'speaker', label: 'Active speaker', hint: 'Only whoever is speaking' },
];

/** People layout for Everyone on stage (docs/setups/08): presets, fill or fit, spacing, room for overlays. */
function GridFields({ p, set }: { p: Layer['props']; set: (v: Layer['props']) => void }) {
  const cur = String(p.layout || 'auto');
  return (
    <>
      <div role="radiogroup" aria-label="Layout" className="grid grid-cols-2 gap-1.5">
        {PRESETS.map((x) => (
          <button key={x.id} type="button" role="radio" aria-checked={cur === x.id} onClick={() => set({ layout: x.id })} title={x.hint}
            className={`rounded-[10px] border px-2 py-1.5 text-left ${cur === x.id ? 'border-black bg-[#F5F6F7]' : 'border-[#D5D8DC] hover:border-black'}`}>
            <span className="block text-[12px] font-semibold">{x.label}</span><span className="block text-[11px] leading-tight text-[#6B6F76]">{x.hint}</span>
          </button>
        ))}
      </div>
      <label className={LABEL}>Cameras<select value={String(p.fit || 'fill')} onChange={(e) => set({ fit: e.target.value })} className={`${FIELD} mt-0.5`}><option value="fill">Fill the tile (crop edges)</option><option value="fit">Show the whole picture</option></select></label>
      <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={Boolean(p.edge)} onChange={(e) => set({ edge: e.target.checked })} /> Edge to edge (no gaps or corners)</label>
      <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={p.avoid !== false} onChange={(e) => set({ avoid: e.target.checked })} /> Make room for titles and banners</label>
      <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={Boolean(p.nameTags)} onChange={(e) => set({ nameTags: e.target.checked })} /> Name tags</label>
      <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={Boolean(p.mirror)} onChange={(e) => set({ mirror: e.target.checked })} /> Mirror everyone's video (name tags stay readable)</label>
      <p className="text-[12px] text-[#6B6F76]">Everyone on stage who isn’t placed in a Person source. The host comes first.</p>
    </>
  );
}

export const Fit = ({ value, set }: { value: unknown; set: (v: string) => void }) => (
  <label className={LABEL}>Fit<select value={String(value)} onChange={(e) => set(e.target.value)} className={`${FIELD} mt-0.5`}><option value="contain">Fit inside</option><option value="cover">Fill and crop</option></select></label>
);

function TextFields({ layer, preview, commit }: { layer: Layer; preview: Edit; commit: Edit }) {
  const p = layer.props;
  const set = (k: string, v: string | number) => commit({ props: { [k]: v } });
  return (
    <>
      <label className={LABEL}>Text<textarea rows={2} value={String(p.text)} onChange={(e) => preview({ props: { text: e.target.value } })} onBlur={() => commit({})} className={`${FIELD} mt-0.5`} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className={LABEL}>Size<input type="number" step={0.1} min={0.5} max={20} value={Number(p.size)} onChange={(e) => e.target.value && preview({ props: { size: Number(e.target.value) } })} onBlur={() => commit({})} className={`${FIELD} mt-0.5`} /></label>
        <label className={LABEL}>Weight<select value={Number(p.weight)} onChange={(e) => set('weight', Number(e.target.value))} className={`${FIELD} mt-0.5`}>{[400, 500, 600, 700, 800].map((w) => <option key={w} value={w}>{w}</option>)}</select></label>
        <label className={LABEL}>Font<select value={String(p.font ?? '')} onChange={(e) => set('font', e.target.value)} className={`${FIELD} mt-0.5`}>
          <option value="">Brand body</option><option value="@heading">Brand heading</option>{FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
        </select></label>
        <label className={LABEL}>Align<select value={String(p.align)} onChange={(e) => set('align', e.target.value)} className={`${FIELD} mt-0.5`}><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select></label>
      </div>
      <ColorField label="Colour" value={String(p.color)} onChange={(v) => set('color', v)} />
      <div className="flex items-end gap-2">
        <div className="flex-1"><ColorField label="Background" value={String(p.background)} alpha="cc" onChange={(v) => set('background', v)} /></div>
        <button type="button" onClick={() => set('background', '#00000000')} className="pb-1.5 text-[12px] underline">None</button>
      </div>
    </>
  );
}

function WebFields({ layer, set }: { layer: Layer; set: (p: Layer['props']) => void }) {
  const [v, setV] = useState(String(layer.props.url));
  const embed = Boolean(layer.props.embed);
  const found = embed ? parseEmbed(v) : null;
  const bad = v !== '' && (embed ? !found : !/^https:\/\/\S+$/.test(v));
  return (
    <>
      <label className={LABEL}>{embed ? 'Link' : 'Address'}<input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => !bad && set({ url: v })} onKeyDown={(e) => e.key === 'Enter' && !bad && set({ url: v })} placeholder={embed ? 'https://www.youtube.com/watch?v=...' : 'https://'} className={`${FIELD} mt-0.5`} /></label>
      {bad && <p className="text-[12px] text-[#C42A14]">{embed ? 'Paste a YouTube, Vimeo, Twitch clip or Google Slides link' : 'Use an address that starts with https://'}</p>}
      {embed ? (
        <>
          {found && <p className="text-[12px] text-[#4A4E55]">{EMBED_LABEL[found.provider]}, ready to play</p>}
          <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={Boolean(layer.props.sound)} onChange={(e) => set({ sound: e.target.checked })} /> Play its sound in the stream</label>
          <p className="text-[12px] text-[#6B6F76]">Only YouTube, Vimeo, Twitch clips and Google Slides, played in a sandbox. Slides must be shared with anyone who has the link.</p>
        </>
      ) : layer.props.widget ? (
        <p className="text-[12px] leading-snug text-[#4A4E55]">Paste this widget’s link. <b>Streamlabs:</b> dashboard, open the widget, copy its Widget URL. <b>StreamElements:</b> My overlays, open the overlay, Copy URL. Keep the link private: it is tied to your account.</p>
      ) : <p className="text-[12px] text-[#6B6F76]">Alert boxes and widgets from StreamElements or Streamlabs work here. The page runs in a sandbox.</p>}
    </>
  );
}

export function SourceFields({ layer, preview, commit, onTest, scenes = [] }: { layer: Layer; preview: Edit; commit: Edit; onTest: (k: 'display' | 'desktop') => Promise<string | null>; scenes?: Scene[] }) {
  const p = layer.props;
  const set = (props: Layer['props']) => commit({ props });
  switch (layer.type) {
    case 'person': return (
      <>
        <label className={LABEL}>Shows
          <select value={String(p.bind)} onChange={(e) => set({ bind: e.target.value })} className={`${FIELD} mt-0.5`}>
            <option value="host">The host</option><option value="host-phone">The host’s phone camera</option><option value="speaker">Whoever is speaking</option>
            {Array.from({ length: 8 }, (_, i) => <option key={i} value={`guest-${i + 1}`}>Guest {i + 1}</option>)}
          </select>
        </label>
        <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={Boolean(p.nameTag)} onChange={(e) => set({ nameTag: e.target.checked })} /> Name tag</label>
        <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={Boolean(p.mirror)} onChange={(e) => set({ mirror: e.target.checked })} /> Mirror (video only, the name tag stays readable)</label>
      </>
    );
    case 'grid': return <GridFields p={p} set={set} />;
    case 'screen': return (
      <>
        <label className={LABEL}>Shows
          <select value={String(Number(p.pick) || 0)} onChange={(e) => set({ pick: Number(e.target.value) })} className={`${FIELD} mt-0.5`}>
            {['The first shared screen', 'The second shared screen', 'The third shared screen', 'The fourth shared screen'].map((label, i) => <option key={label} value={i}>{label}</option>)}
          </select>
        </label>
        <Fit value={p.fit} set={(v) => set({ fit: v })} />
        <p className="text-[12px] text-[#6B6F76]">Shows a screen shared by anyone on stage. With several screens shared at once, each is its own source: put two Shared screen sources side by side and pick the first and the second.</p>
      </>
    );
    case 'camera': return (
      <>
        <DevicePick kind="videoinput" label="Camera or capture card" value={String(p.deviceId)} onPick={(id, name) => set({ deviceId: id, device: name })} />
        <DevicePick kind="audioinput" label="Sound from this device" optional="No sound (most webcams)" value={String(p.audioDeviceId ?? '')} onPick={(id, name) => set({ audioDeviceId: id, audioDevice: name })} />
        <p className="text-[12px] text-[#6B6F76]">For a console or a second PC through a capture card, pick the card here and its sound. It appears in the mixer.</p>
        <Fit value={p.fit} set={(v) => set({ fit: v })} />
        <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={Boolean(p.mirror)} onChange={(e) => set({ mirror: e.target.checked })} /> Mirror</label>
      </>
    );
    case 'display': return (
      <>
        <Fit value={p.fit} set={(v) => set({ fit: v })} />
        <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={Boolean(p.audio)} onChange={(e) => set({ audio: e.target.checked })} /> Include its sound</label>
        <p className="text-[12px] text-[#6B6F76]">When you go live, your browser asks which screen, window or tab to show. Turn on “Share audio” to bring the game’s sound.</p>
        <CaptureTest kind="display" onTest={onTest} />
      </>
    );
    case 'audio': return <><DevicePick kind="audioinput" label="Microphone or audio input" value={String(p.deviceId)} onPick={(id, name) => set({ deviceId: id, device: name })} /><p className="text-[12px] text-[#6B6F76]">Heard in the stream, not shown on screen. Set its level in the mixer.</p></>;
    case 'desktop': return (
      <>
        <p className="text-[12px] leading-snug text-[#4A4E55]">The sound of your game, music or apps. When you go live, your browser asks what to capture: pick the game’s screen, window or tab and turn on “Share audio”. Windows can share all system sound; on a Mac browsers share a tab’s sound, so for a console use a capture card on a Webcam source.</p>
        <CaptureTest kind="desktop" onTest={onTest} />
      </>
    );
    case 'image': return (
      <>
        <FilePick want="image" accept={IMAGE_ACCEPT} label={p.src ? 'Replace image' : 'Choose an image'} onFiles={([u]) => set({ src: u })} />
        <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={p.src === '@logo'} onChange={(e) => set({ src: e.target.checked ? '@logo' : '' })} /> Use the brand logo (changes with the brand)</label>
        <Fit value={p.fit} set={(v) => set({ fit: v })} />
      </>
    );
    case 'video': return <MediaFields layer={layer} set={set} commit={commit} />;
    case 'slideshow': return <SlideshowFields layer={layer} set={set} />;
    case 'text': return <TextFields layer={layer} preview={preview} commit={commit} />;
    case 'color': return (
      <>
        <ColorField label="Fill" value={String(p.color)} onChange={(v) => set({ color: v })} />
        <ColorField label="Outline" value={String(p.stroke ?? '#000000')} onChange={(v) => set({ stroke: v })} />
        <label className={LABEL}>Outline width (px)
          <input type="number" min={0} max={40} value={Number(p.strokeWidth) || 0} onChange={(e) => set({ strokeWidth: Math.max(0, Math.min(40, Number(e.target.value) || 0)) })} className={`${FIELD} mt-0.5`} />
        </label>
        <p className="text-[12px] text-[#6B6F76]">Pick the shape under Appearance. A thin, wide shape makes a line or a bar.</p>
      </>
    );
    case 'web': return <WebFields key={layer.id} layer={layer} set={set} />;
    case 'scene': return (
      <>
        <label className={LABEL}>Scene to show
          <select value={String(p.sceneId)} onChange={(e) => set({ sceneId: e.target.value })} className={`${FIELD} mt-0.5`}>
            <option value="">Choose a scene</option>
            {scenes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <p className="text-[12px] text-[#6B6F76]">Build an overlay once (a frame, your socials, a logo) and show it in many scenes. Edit it there and every scene follows.</p>
      </>
    );
    case 'widget': return <WidgetFields layer={layer} preview={preview} commit={commit} />;
    case 'alerts': return <AlertFields layer={layer} preview={preview} commit={commit} />;
  }
}
