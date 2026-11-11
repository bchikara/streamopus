'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { API_BASE_URL } from '@/lib/api-config';
import { assetUrl } from '@/lib/stage/assets';
import type { Layer } from '@/lib/stage/scene';

/** The settings that belong to one kind of source (OBS's Properties dialog). */

export const FIELD = 'w-full rounded-[8px] border border-[#D5D8DC] bg-white px-2 py-1.5 text-[13px] tabular-nums outline-none focus:border-black';
export const LABEL = 'block text-[12px] text-[#6B6F76]';
const CHECK = 'flex items-center gap-2 text-[13px]';
const BTN = 'w-full rounded-full border-[1.5px] border-black px-3 py-1.5 text-[13px] font-medium hover:bg-black hover:text-white disabled:opacity-40';

export type Edit = (patch: Partial<Layer>) => void;

async function upload(file: File): Promise<string> {
  const form = new FormData();
  form.append('file', file);
  const token = localStorage.getItem('token');
  const r = await fetch(`${API_BASE_URL}/api/setups/assets`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  const d = (await r.json().catch(() => ({}))) as { url?: string; message?: string };
  if (!d.url) throw new Error(d.message || 'Upload failed');
  return d.url;
}

function FilePick({ accept, multiple, label, onFiles }: { accept: string; multiple?: boolean; label: string; onFiles: (urls: string[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<string | null>(null);
  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setState('Uploading…');
    try { onFiles(await Promise.all(Array.from(files).map(upload))); setState(null); } catch (e) { setState(e instanceof Error ? e.message : 'Upload failed'); }
    if (input.current) input.current.value = '';
  };
  return (
    <div>
      <input ref={input} type="file" accept={accept} multiple={multiple} className="sr-only" onChange={(e) => void pick(e.target.files)} />
      <button type="button" onClick={() => input.current?.click()} className={BTN}>{label}</button>
      {state && <p role="status" className="mt-1 text-[12px] text-[#4A4E55]">{state}</p>}
    </div>
  );
}

/** Cameras or microphones on this computer. Names appear once the browser has been allowed to use them. */
function useDevices(kind: MediaDeviceKind) {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  const refresh = useCallback(async () => {
    const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
    setList((all ?? []).filter((d) => d.kind === kind));
  }, [kind]);
  useEffect(() => {
    void refresh();
    navigator.mediaDevices?.addEventListener('devicechange', refresh);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', refresh);
  }, [refresh]);
  const allow = async () => {
    const s = await navigator.mediaDevices.getUserMedia(kind === 'videoinput' ? { video: true } : { audio: true }).catch(() => null);
    s?.getTracks().forEach((t) => t.stop());
    await refresh();
  };
  return { list, named: list.some((d) => d.label), allow };
}

function DevicePick({ kind, layer, set }: { kind: 'videoinput' | 'audioinput'; layer: Layer; set: (p: Layer['props']) => void }) {
  const { list, named, allow } = useDevices(kind);
  const word = kind === 'videoinput' ? 'camera' : 'microphone';
  if (!named) return <button type="button" onClick={() => void allow()} className={BTN}>Allow {word} access to choose one</button>;
  return (
    <label className={LABEL}>{kind === 'videoinput' ? 'Camera' : 'Input'}
      <select value={String(layer.props.deviceId)} onChange={(e) => { const d = list.find((x) => x.deviceId === e.target.value); set({ deviceId: e.target.value, device: d?.label ?? '' }); }} className={`${FIELD} mt-0.5`}>
        <option value="">Choose a {word}</option>
        {list.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
      </select>
    </label>
  );
}

const Fit = ({ value, set }: { value: unknown; set: (v: string) => void }) => (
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
        <label className={LABEL}>Colour<input type="color" value={String(p.color).slice(0, 7)} onChange={(e) => set('color', e.target.value)} className="mt-0.5 h-8 w-full rounded-[8px]" /></label>
        <label className={LABEL}>Align<select value={String(p.align)} onChange={(e) => set('align', e.target.value)} className={`${FIELD} mt-0.5`}><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select></label>
      </div>
      <div className="flex items-end gap-2">
        <label className={`${LABEL} flex-1`}>Background<input type="color" value={String(p.background).slice(0, 7)} onChange={(e) => set('background', `${e.target.value}cc`)} className="mt-0.5 h-8 w-full rounded-[8px]" /></label>
        <button type="button" onClick={() => set('background', '#00000000')} className="pb-1.5 text-[12px] underline">None</button>
      </div>
    </>
  );
}

function SlideshowFields({ layer, set }: { layer: Layer; set: (p: Layer['props']) => void }) {
  const srcs = String(layer.props.srcs).split('|').filter(Boolean);
  return (
    <>
      {srcs.length > 0 && (
        <ul className="grid grid-cols-4 gap-1.5">
          {srcs.map((s, i) => (
            <li key={`${s}${i}`} className="group relative aspect-square overflow-hidden rounded-[8px] bg-[#F1F2F4]">
              {/* eslint-disable-next-line @next/next/no-img-element -- presigned asset URL */}
              <img src={assetUrl(s)} alt="" className="h-full w-full object-cover" />
              <button type="button" aria-label={`Remove image ${i + 1}`} onClick={() => set({ srcs: srcs.filter((_, j) => j !== i).join('|') })} className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100"><X size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      <FilePick accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" multiple label={srcs.length ? 'Add more images' : 'Choose images'} onFiles={(urls) => set({ srcs: [...srcs, ...urls].slice(0, 20).join('|') })} />
      <div className="grid grid-cols-2 gap-2">
        <label className={LABEL}>Seconds each<input type="number" min={2} max={120} value={Number(layer.props.seconds)} onChange={(e) => e.target.value && set({ seconds: Number(e.target.value) })} className={`${FIELD} mt-0.5`} /></label>
        <Fit value={layer.props.fit} set={(v) => set({ fit: v })} />
      </div>
    </>
  );
}

function WebFields({ layer, set }: { layer: Layer; set: (p: Layer['props']) => void }) {
  const [v, setV] = useState(String(layer.props.url));
  const bad = v !== '' && !/^https:\/\/\S+$/.test(v);
  return (
    <>
      <label className={LABEL}>Address<input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => !bad && set({ url: v })} onKeyDown={(e) => e.key === 'Enter' && !bad && set({ url: v })} placeholder="https://" className={`${FIELD} mt-0.5`} /></label>
      {bad && <p className="text-[12px] text-[#C42A14]">Use an address that starts with https://</p>}
      <p className="text-[12px] text-[#6B6F76]">Alert boxes and widgets from StreamElements or Streamlabs work here. The page runs in a sandbox.</p>
    </>
  );
}

export function SourceFields({ layer, preview, commit, onPreviewScreen }: { layer: Layer; preview: Edit; commit: Edit; onPreviewScreen: () => void }) {
  const p = layer.props;
  const set = (props: Layer['props']) => commit({ props });
  switch (layer.type) {
    case 'person': return (
      <>
        <label className={LABEL}>Shows
          <select value={String(p.bind)} onChange={(e) => set({ bind: e.target.value })} className={`${FIELD} mt-0.5`}>
            <option value="host">The host</option><option value="speaker">Whoever is speaking</option>
            {Array.from({ length: 8 }, (_, i) => <option key={i} value={`guest-${i + 1}`}>Guest {i + 1}</option>)}
          </select>
        </label>
        <label className={CHECK}><input type="checkbox" checked={Boolean(p.nameTag)} onChange={(e) => set({ nameTag: e.target.checked })} /> Name tag</label>
      </>
    );
    case 'grid': return <><label className={CHECK}><input type="checkbox" checked={Boolean(p.nameTags)} onChange={(e) => set({ nameTags: e.target.checked })} /> Name tags</label><p className="text-[12px] text-[#6B6F76]">Everyone on stage who isn’t placed in a Person source.</p></>;
    case 'screen': return <><Fit value={p.fit} set={(v) => set({ fit: v })} /><p className="text-[12px] text-[#6B6F76]">Shows a screen shared by anyone on stage.</p></>;
    case 'camera': return (
      <>
        <DevicePick kind="videoinput" layer={layer} set={set} />
        <Fit value={p.fit} set={(v) => set({ fit: v })} />
        <label className={CHECK}><input type="checkbox" checked={Boolean(p.mirror)} onChange={(e) => set({ mirror: e.target.checked })} /> Mirror</label>
      </>
    );
    case 'display': return (
      <>
        <Fit value={p.fit} set={(v) => set({ fit: v })} />
        <label className={CHECK}><input type="checkbox" checked={Boolean(p.audio)} onChange={(e) => set({ audio: e.target.checked })} /> Include its sound (tabs and, on Windows, the whole screen)</label>
        <p className="text-[12px] text-[#6B6F76]">When you go live, your browser asks which screen, window or tab to show here.</p>
        <button type="button" onClick={onPreviewScreen} className={BTN}>Preview it here</button>
      </>
    );
    case 'audio': return <><DevicePick kind="audioinput" layer={layer} set={set} /><p className="text-[12px] text-[#6B6F76]">Heard in the stream, not shown on screen.</p></>;
    case 'image': case 'video': return (
      <>
        <FilePick accept={layer.type === 'image' ? 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml' : 'video/mp4,video/webm'} label={p.src ? 'Replace file' : `Choose ${layer.type === 'image' ? 'an image' : 'a video'}`} onFiles={([u]) => set({ src: u })} />
        <Fit value={p.fit} set={(v) => set({ fit: v })} />
        {layer.type === 'video' && <label className={CHECK}><input type="checkbox" checked={Boolean(p.loop)} onChange={(e) => set({ loop: e.target.checked })} /> Loop</label>}
      </>
    );
    case 'slideshow': return <SlideshowFields layer={layer} set={set} />;
    case 'text': return <TextFields layer={layer} preview={preview} commit={commit} />;
    case 'color': return <label className={LABEL}>Colour<input type="color" value={String(p.color).slice(0, 7)} onChange={(e) => set({ color: e.target.value })} className="mt-0.5 h-8 w-full rounded-[8px]" /></label>;
    case 'web': return <WebFields key={layer.id} layer={layer} set={set} />;
  }
}
