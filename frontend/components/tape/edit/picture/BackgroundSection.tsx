'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { Pipette } from 'lucide-react';
import { BG_LIMITS, DEFAULT_BLUR, DEFAULT_COLOR, DEFAULT_KEY, cleanBackground, type BackgroundMode, type PictureBackground } from '@/lib/edit/background';
import { assetUrl } from '@/lib/stage/assets';
import { SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { FilePick } from '@/components/tape/setups/scenes/SourceFields';
import type { Editor } from '../editor';
import { loadSegmenter, onSegmenter, segmenterSlow, segmenterState } from '../background/segmenter';
import { compositorReady } from '../background/compositor';
import { Section, SliderRow, TOOL_BTN, percent, type PictureTarget } from './controls';
import { pictureUi, usePictureUi } from './pictureUi';

/**
 * A camera's background: Off, Blur, Colour, Image or Canvas, found by AI (any room) or by a green screen.
 *
 * Pattern (research in the export-background agent report): Zoom and Meet offer None / Blur / image as one row
 * of choices on the person's own picture, and Zoom's "I have a green screen" lets you click the video to pick the
 * key colour; Riverside's editor puts blur, transparent and image backgrounds on the selected speaker; OBS's
 * Chroma Key keeps similarity, smoothness and spill as the only three sliders. So: one row of modes, the method
 * under it (Auto first, as everyone does), a pick-on-the-picture tool for the key colour, three sliders, and one
 * calm line when the preview cannot keep up. Everything is one undo step and saves itself.
 */

const MODES: Array<{ id: BackgroundMode | 'off'; label: string }> = [
  { id: 'off', label: 'Off' }, { id: 'blur', label: 'Blur' }, { id: 'color', label: 'Colour' }, { id: 'image', label: 'Image' }, { id: 'canvas', label: 'Canvas' },
];
const SWATCHES = ['#f6f7f8', '#ffffff', '#0b0a0a', '#c7f000', '#2b2e33', '#1f4fff'];
const hex = (rgb: [number, number, number]) => `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;

function useSegmenterNote(on: boolean): string | null {
  const state = useSyncExternalStore(onSegmenter, segmenterState, segmenterState);
  const slow = useSyncExternalStore(onSegmenter, segmenterSlow, segmenterSlow);
  useEffect(() => { if (on) void loadSegmenter(); }, [on]);
  if (!on) return null;
  if (state === 'loading') return 'Getting background removal ready…';
  if (state === 'failed' || !compositorReady()) return 'This browser cannot show it here. The export still removes the background.';
  if (slow) return 'This computer previews every other frame. The export uses every frame.';
  return null;
}

/** Images the show already uses (its image layers), for one-click picking. */
function useShowImages(editor: Editor): string[] {
  const overlays = editor.store.doc.overlays;
  return useMemo(() => [...new Set(overlays.flatMap((o) => {
    const src = o.layer.type === 'image' ? (o.layer.props as { src?: unknown }).src : undefined;
    return typeof src === 'string' && src.startsWith('/api/setups/assets/') ? [src] : [];
  }))].slice(0, 12), [overlays]);
}

function KeyControls({ target, bg, set, preview, settle }: { target: PictureTarget; bg: PictureBackground; set: (b: PictureBackground, label: string) => void; preview: (b: PictureBackground) => void; settle: (label: string) => void }) {
  const ui = usePictureUi();
  const key = bg.key ?? DEFAULT_KEY;
  const picking = ui.tool?.kind === 'key' && ui.tool.personId === target.personId;
  useEffect(() => {
    if (!picking) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); pictureUi.setTool(null); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [picking]);
  const pick = () => {
    if (picking) { pictureUi.setTool(null); return; }
    pictureUi.setTool({ kind: 'key', personId: target.personId, picture: target.kind, src: target.src, onPick: (rgb) => { set({ ...bg, key: { ...key, color: hex(rgb) } }, `${target.name}: green screen colour`); pictureUi.setTool(null); } });
  };
  const slider = (k: 'similarity' | 'smoothness' | 'spill', label: string, step: number) => (
    <SliderRow label={label} value={key[k]} min={BG_LIMITS[k][0]} max={BG_LIMITS[k][1]} step={step} show={percent} testId={`bg-key-${k}`}
      onChange={(v) => preview({ ...bg, key: { ...key, [k]: v } })} onDone={() => settle(`${target.name}: green screen ${label.toLowerCase()}`)}
      onReset={() => set({ ...bg, key: { ...key, [k]: DEFAULT_KEY[k] } }, `${target.name}: green screen ${label.toLowerCase()}`)} />
  );
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <button type="button" className={TOOL_BTN} aria-pressed={picking} data-testid="bg-key-pick" onClick={pick} title="Click the green screen in the preview">
          <Pipette size={14} aria-hidden />{picking ? 'Click the screen in the preview' : 'Pick screen colour'}
        </button>
        <span className="h-6 w-6 rounded-full border-[1.5px] border-black" style={{ background: key.color }} aria-label={`Screen colour ${key.color}`} data-testid="bg-key-colour" />
      </div>
      {slider('similarity', 'Similarity', 0.01)}
      {slider('smoothness', 'Smoothness', 0.01)}
      {slider('spill', 'Spill', 0.05)}
    </div>
  );
}

export function BackgroundSection({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const bg = target.picture.bg;
  const images = useShowImages(editor);
  const note = useSegmenterNote(Boolean(bg) && bg?.method !== 'key');
  if (target.kind !== 'camera') return null;
  const withBg = (next: PictureBackground | undefined) => ({ ...target.picture, bg: cleanBackground(next) });
  const set = (next: PictureBackground | undefined, label: string) => target.set(withBg(next), label);
  const preview = (next: PictureBackground) => target.preview(withBg(next));
  const choose = (mode: BackgroundMode | 'off') => {
    if (mode === 'off') { set(undefined, `${target.name}: background off`); return; }
    const next: PictureBackground = { ...(bg ?? {}), mode };
    if (mode === 'blur') next.blur = bg?.blur ?? DEFAULT_BLUR;
    if (mode === 'color') next.color = bg?.color ?? DEFAULT_COLOR;
    if (mode === 'image') next.image = bg?.image ?? images[0];
    set(next, `${target.name}: background ${MODES.find((m) => m.id === mode)?.label.toLowerCase()}`);
  };
  const current = bg?.mode ?? 'off';
  return (
    <Section title="Background">
      <div role="radiogroup" aria-label="Background" className={`${SEGMENTED} flex-wrap`} data-testid="bg-mode">
        {MODES.map((m) => <button key={m.id} type="button" role="radio" aria-checked={current === m.id} className={`${SEGMENT} !px-2.5 !py-1 !text-[12px]`} onClick={() => choose(m.id)}>{m.label}</button>)}
      </div>
      {bg && (
        <>
          <div role="radiogroup" aria-label="Find the person by" className={SEGMENTED} data-testid="bg-method">
            <button type="button" role="radio" aria-checked={bg.method !== 'key'} className={`${SEGMENT} !px-3 !py-1 !text-[12px]`} onClick={() => set({ ...bg, method: undefined }, `${target.name}: background by AI`)}>Auto (AI)</button>
            <button type="button" role="radio" aria-checked={bg.method === 'key'} className={`${SEGMENT} !px-3 !py-1 !text-[12px]`} onClick={() => set({ ...bg, method: 'key', key: bg.key ?? DEFAULT_KEY }, `${target.name}: green screen`)}>Green screen</button>
          </div>
          {bg.mode === 'blur' && (
            <SliderRow label="Strength" value={bg.blur ?? DEFAULT_BLUR} min={BG_LIMITS.blur[0]} max={BG_LIMITS.blur[1]} step={0.05} show={percent} testId="bg-blur"
              onChange={(v) => preview({ ...bg, blur: v })} onDone={() => target.settle(`${target.name}: background blur`)} onReset={() => set({ ...bg, blur: DEFAULT_BLUR }, `${target.name}: background blur`)} />
          )}
          {bg.mode === 'color' && (
            <div className="flex flex-wrap items-center gap-2">
              {SWATCHES.map((c) => <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={bg.color === c} onClick={() => set({ ...bg, color: c }, `${target.name}: background colour`)} className="h-7 w-7 rounded-full border-[1.5px] border-black aria-pressed:outline aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-black" style={{ background: c }} />)}
              <input type="color" aria-label="Any colour" data-testid="bg-colour" value={bg.color ?? DEFAULT_COLOR} onChange={(e) => preview({ ...bg, color: e.target.value })} onBlur={() => target.settle(`${target.name}: background colour`)} className="h-7 w-10 cursor-pointer rounded border-[1.5px] border-black bg-white" />
            </div>
          )}
          {bg.mode === 'image' && (
            <div className="space-y-2">
              {images.length > 0 && (
                <div className="grid grid-cols-4 gap-1.5">
                  {images.map((src) => (
                    <button key={src} type="button" aria-pressed={bg.image === src} aria-label="Use this image" onClick={() => set({ ...bg, image: src }, `${target.name}: background image`)}
                      className="aspect-video overflow-hidden rounded-[6px] border-[1.5px] border-black/20 aria-pressed:border-black aria-pressed:outline aria-pressed:outline-2 aria-pressed:outline-black">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={assetUrl(src)} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
              <FilePick accept="image/png,image/jpeg,image/webp" label="Upload an image" want="image" onFiles={([url]) => { if (url) set({ ...bg, image: url }, `${target.name}: background image`); }} />
              {!bg.image && <p className="text-[12px] text-[#4A4E55]">Pick or upload an image. Until then the background is plain.</p>}
            </div>
          )}
          {bg.mode === 'canvas' && <p className="text-[12px] text-[#4A4E55]">The edit’s own background shows behind them.</p>}
          {bg.method === 'key' && <KeyControls target={target} bg={bg} set={set} preview={preview} settle={target.settle} />}
          {note && <p role="status" className="text-[12px] text-[#4A4E55]" data-testid="bg-note">{note}</p>}
        </>
      )}
    </Section>
  );
}
