'use client';

import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { assetUrl } from '@/lib/stage/assets';
import { MAX_SLIDES, type Layer } from '@/lib/stage/scene';
import { CAROUSEL_LABEL, CAROUSEL_TRANSITIONS, isVideoSrc, readTransition } from '@/lib/stage/carousel';
import { BTN, CHECK, FIELD, Fit, FilePick, LABEL, sendFile, type Edit } from './SourceFields';
import { CHECKBOX } from '@/components/tape/ui';

/**
 * Settings for media files: a video, a Sound file (a media layer with
 * `sound`, heard and never drawn) and the image slideshow, which can import a
 * PDF deck as one picture per page and be clicked through live (OBS Image
 * Slide Show with "Manual" playback; StreamYard and Riverside import PDF
 * slides the same way, one image per page). On a timer it is a media
 * carousel: pictures and short silent clips with OBS Image Slide Show's
 * transitions (cut, crossfade, slide, wipe), in step on every renderer.
 */

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml';
const VIDEO_ACCEPT = 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov';
export const SOUND_ACCEPT = 'audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,.mp3,.wav,.m4a,.aac,.ogg';

export function MediaFields({ layer, set, commit }: { layer: Layer; set: (p: Layer['props']) => void; commit: Edit }) {
  const p = layer.props;
  const sound = Boolean(p.sound);
  const heard = !p.muted && !layer.muted;
  return (
    <>
      <FilePick want={sound ? 'sound' : 'video'} accept={sound ? SOUND_ACCEPT : VIDEO_ACCEPT} label={p.src ? 'Replace file' : sound ? 'Choose a sound file' : 'Choose a video'} onFiles={([u]) => set({ src: u })} />
      {p.src ? <p className="text-[12px] text-[#4A4E55]">{sound ? 'Sound file added.' : 'Video added.'} It starts each time this scene goes on.</p> : null}
      {!sound && <Fit value={p.fit} set={(v) => set({ fit: v })} />}
      <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={Boolean(p.loop)} onChange={(e) => set({ loop: e.target.checked })} /> Loop (off: plays once)</label>
      <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={heard} onChange={(e) => commit({ muted: !e.target.checked, props: { muted: !e.target.checked } })} /> {sound ? 'Play it in the stream' : 'Play its sound'}</label>
      <p className="text-[12px] text-[#6B6F76]">{sound ? 'Heard in the stream and the studio, not shown on screen. Set its level in the mixer.' : 'MP4 (H.264) or WebM. iPhone videos in HEVC need exporting as MP4 first.'}</p>
    </>
  );
}

/** "Import slides from a PDF": the server draws each page as a picture (backend services/setupAssets.ts). */
function PdfImport({ onSlides }: { onSlides: (urls: string[], more: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) { setState('PDFs can be up to 50 MB. Export the deck with smaller pictures.'); return; }
    setState('Importing slides…');
    try {
      const d = await sendFile('/api/setups/assets/slides', file);
      const urls = Array.isArray(d.urls) ? d.urls.filter((u): u is string => typeof u === 'string') : [];
      onSlides(urls, d.more === true);
      setState(d.more === true ? `Imported the first ${MAX_SLIDES} pages.` : `Imported ${urls.length} slide${urls.length === 1 ? '' : 's'}.`);
    } catch (e) { setState(e instanceof Error ? e.message : 'Could not import that PDF.'); }
    if (input.current) input.current.value = '';
  };
  return (
    <div>
      <input ref={input} type="file" accept="application/pdf,.pdf,.ppt,.pptx,.key" className="sr-only" aria-label="Import slides from a PDF" onChange={(e) => void pick(e.target.files?.[0])} />
      <button type="button" onClick={() => input.current?.click()} className={BTN}>Import slides from a PDF</button>
      {state && <p role="status" className="mt-1 text-[12px] text-[#4A4E55]">{state}</p>}
      <p className="mt-1 text-[12px] leading-snug text-[#6B6F76]">From PowerPoint or Keynote: File, Export, PDF. From Google Slides: File, Download, PDF.</p>
    </div>
  );
}

const STEP = 'grid h-8 w-8 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] disabled:opacity-30';

export function SlideshowFields({ layer, set }: { layer: Layer; set: (p: Layer['props']) => void }) {
  const srcs = String(layer.props.srcs).split('|').filter(Boolean);
  const click = layer.props.advance === 'click';
  const at = Math.min(Math.max(0, Number(layer.props.index) || 0), Math.max(0, srcs.length - 1));
  const put = (next: string[], extra: Layer['props'] = {}) => set({ srcs: next.slice(0, MAX_SLIDES).join('|'), ...extra });
  return (
    <>
      {srcs.length > 0 && (
        <ul className="grid max-h-[220px] grid-cols-4 gap-1.5 overflow-y-auto">
          {srcs.map((s, i) => (
            <li key={`${s}${i}`} className={`group relative aspect-square overflow-hidden rounded-[8px] bg-[#F1F2F4] ${click && i === at ? 'outline outline-2 outline-black' : ''}`}>
              {isVideoSrc(s)
                ? <video src={assetUrl(s)} muted playsInline preload="metadata" aria-label={`Clip ${i + 1}`} className="h-full w-full object-cover" />
                // eslint-disable-next-line @next/next/no-img-element -- presigned asset URL
                : <img src={assetUrl(s)} alt={`Slide ${i + 1}`} className="h-full w-full object-cover" />}
              <span className="absolute bottom-0.5 left-0.5 rounded bg-white/90 px-1 text-[10px] font-semibold tabular-nums">{i + 1}</span>
              <button type="button" aria-label={`Remove image ${i + 1}`} onClick={() => put(srcs.filter((_, j) => j !== i), { index: Math.min(at, Math.max(0, srcs.length - 2)) })} className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100"><X size={12} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <PdfImport onSlides={(urls) => put(srcs.length ? [...srcs, ...urls] : urls, srcs.length ? {} : { advance: 'click', index: 0 })} />
      <FilePick want="image" accept={IMAGE_ACCEPT} multiple label={srcs.length ? 'Add more images' : 'Choose images'} onFiles={(urls) => put([...srcs, ...urls])} />
      {!click && <FilePick want="video" accept={VIDEO_ACCEPT} multiple label="Add short clips (played silent)" onFiles={(urls) => put([...srcs, ...urls])} />}
      <p className="text-[12px] text-[#6B6F76]">{srcs.length} of {MAX_SLIDES} items.</p>
      <label className={LABEL}>Changes
        <select value={click ? 'click' : 'auto'} onChange={(e) => set({ advance: e.target.value })} className={`${FIELD} mt-0.5`}>
          <option value="auto">On a timer</option><option value="click">When I click Next (slides)</option>
        </select>
      </label>
      {click ? (
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Previous slide" disabled={at <= 0} onClick={() => set({ index: at - 1 })} className={STEP}><ChevronLeft size={16} aria-hidden /></button>
          <span className="flex-1 text-center text-[13px] tabular-nums">Starts on slide {srcs.length ? at + 1 : 0} of {srcs.length}</span>
          <button type="button" aria-label="Next slide" disabled={at >= srcs.length - 1} onClick={() => set({ index: at + 1 })} className={STEP}><ChevronRight size={16} aria-hidden /></button>
        </div>
      ) : null}
      <p className="text-[12px] leading-snug text-[#6B6F76]">{click ? 'Live, Next and Previous appear under the program in the studio. A presentation clicker (Page Down, Page Up) works too.' : 'Each picture or clip shows for the seconds you set, then the next. The studio and the stream show the same one at the same time.'}</p>
      <div className="grid grid-cols-2 gap-2">
        {!click && <label className={LABEL}>Seconds each<input type="number" min={2} max={120} value={Number(layer.props.seconds)} onChange={(e) => e.target.value && set({ seconds: Number(e.target.value) })} className={`${FIELD} mt-0.5`} /></label>}
        {!click && (
          <label className={LABEL}>Transition
            <select value={readTransition(layer.props.transition)} onChange={(e) => set({ transition: e.target.value })} className={`${FIELD} mt-0.5`}>
              {CAROUSEL_TRANSITIONS.map((t) => <option key={t} value={t}>{CAROUSEL_LABEL[t]}</option>)}
            </select>
          </label>
        )}
        <Fit value={layer.props.fit} set={(v) => set({ fit: v })} />
      </div>
    </>
  );
}
