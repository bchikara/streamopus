'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { applyColor, type Picture } from '@/lib/edit/picture';
import { displayTurn } from '@/lib/edit/pictureDisplay';
import { knownKind, videoTurn, type TurnPoints } from '@/lib/edit/videoTurn';
import { BUILTIN_LOOKS, amountOf, applyLook, type LookRef } from '@/lib/edit/looks';
import { deleteLook, listLooks, lutMissing, lutNow, onLutsChanged, uploadLook, type ImportedLook } from '@/lib/edit/looksApi';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { Section, SliderRow, TOOL_BTN, percent, type PictureTarget } from './controls';
import { grab, videoOf, type Frame } from './sample';

/**
 * A camera's look: None, six built-ins, or a .cube LUT the person imported, with an Intensity.
 *
 * Pattern: CapCut's and Instagram's filter rows show each look as a thumbnail of the person's own frame, one
 * tap to try, one strength slider under it; Premiere's Lumetri puts the Look (built-in or a browsed .cube) after
 * Basic Correction with an Intensity slider right below it. So: a row of live thumbnails (this frame, with the
 * person's colour settings, through each look), Intensity under the row once a look is on, and Import .cube at
 * the end of the row. A LUT made for log footage gets one calm line suggesting a lower intensity (the common
 * complaint: a camera-log LUT on a webcam crushes shadows and oversaturates skin). Everything is one undo step.
 */

const THUMB_W = 72;

/** One thumbnail: the frame with the picture's colour, through a look (null: none), as the tile would show it. */
function thumbOf(f: Frame, base: Float32Array, look: LookRef | null, turn: TurnPoints): string | null {
  const lut = look ? lutNow(look.id) : null;
  if (look && !lut) return null;
  const c = document.createElement('canvas');
  c.width = f.w; c.height = f.h;
  const g = c.getContext('2d');
  if (!g) return null;
  const img = g.createImageData(f.w, f.h);
  for (let i = 0, o = 0; i < base.length; i += 3, o += 4) {
    const v = lut ? applyLook(lut, 1, [base[i], base[i + 1], base[i + 2]]) : [base[i], base[i + 1], base[i + 2]];
    // The frame holds the file's values; the page shows a video through the browser's measured turn (videoTurn.ts).
    img.data[o] = displayTurn(v[0], turn) * 255; img.data[o + 1] = displayTurn(v[1], turn) * 255; img.data[o + 2] = displayTurn(v[2], turn) * 255; img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL();
}

/** Thumbnails for every look, made from the person's current frame; remade when the colour or the list changes. */
function useThumbs(target: PictureTarget, ids: string[]): Record<string, string> {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);
  useEffect(() => onLutsChanged(() => setTick((t) => t + 1)), []);
  const colour: Picture = { ...target.picture, look: undefined, bg: undefined, follow: undefined };
  const key = `${target.seatId}|${JSON.stringify(colour)}|${ids.join()}|${tick}`;
  useEffect(() => {
    const v = videoOf(target.seatId);
    const f = v ? grab(v, THUMB_W) : null;
    if (!f) return;
    const base = new Float32Array(f.w * f.h * 3);
    for (let i = 0, o = 0; i < f.data.length; i += 4, o += 3) {
      const c = applyColor(colour, [f.data[i] / 255, f.data[i + 1] / 255, f.data[i + 2] / 255]);
      base[o] = c[0]; base[o + 1] = c[1]; base[o + 2] = c[2];
    }
    const out: Record<string, string> = {};
    const turn = videoTurn((v && knownKind(v.currentSrc)) || 'h264').points;
    for (const id of ['none', ...ids]) { const t = thumbOf(f, base, id === 'none' ? null : { id }, turn); if (t) out[id] = t; }
    setThumbs(out);
    // `key` holds everything the thumbnails are made from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return thumbs;
}

function Swatch({ id, name, on, thumb, onPick, onRemove }: { id: string; name: string; on: boolean; thumb?: string; onPick: () => void; onRemove?: () => void }) {
  return (
    <div className="group relative w-[72px] shrink-0">
      <button type="button" aria-pressed={on} onClick={onPick} data-testid={`picture-look-${id.startsWith('lut:') ? 'lut' : id}`} data-look={id} title={name}
        className={`block w-full overflow-hidden rounded-[10px] border-2 text-left aria-pressed:border-black ${on ? '' : 'border-transparent hover:border-[#C9CDD2]'} ${FOCUS}`}>
        <span className="block aspect-video w-full bg-[#2B2E33] bg-cover bg-center" style={thumb ? { backgroundImage: `url(${thumb})` } : undefined} />
        <span className={`block truncate px-1 py-0.5 text-[11px] ${on ? 'font-semibold text-black' : 'text-[#4A4E55]'}`}>{name}</span>
      </button>
      {onRemove && (
        <button type="button" aria-label={`Remove ${name}`} onClick={onRemove}
          className={`absolute right-0.5 top-0.5 hidden h-5 w-5 place-items-center rounded-full before:absolute before:content-[''] before:-inset-[2px] bg-white/90 text-black group-hover:grid group-focus-within:grid ${FOCUS}`}><X size={12} aria-hidden /></button>
      )}
    </div>
  );
}

function useImported(editor: Editor) {
  const [looks, setLooks] = useState<ImportedLook[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; void listLooks().then((l) => { if (live && l) setLooks(l); }); return () => { live = false; }; }, []);
  const add = useCallback(async (file: File): Promise<ImportedLook | null> => {
    setBusy(true);
    const r = await uploadLook(file);
    setBusy(false);
    if (!r.look) { editor.store.say(r.message ?? 'Could not import that look.'); return null; }
    setLooks((l) => [r.look as ImportedLook, ...l]);
    return r.look;
  }, [editor]);
  const remove = useCallback(async (look: ImportedLook) => {
    const r = await deleteLook(look.id);
    if (!r.ok) { editor.store.say(r.message ?? 'Could not remove that look.'); return; }
    setLooks((l) => l.filter((x) => x.id !== look.id));
  }, [editor]);
  return { looks, busy, add, remove };
}

export function LookSection({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const imported = useImported(editor);
  const input = useRef<HTMLInputElement>(null);
  const p = target.picture;
  const current = p.look;
  const ids = [...BUILTIN_LOOKS.map((l) => l.id as string), ...imported.looks.map((l) => l.id)];
  const thumbs = useThumbs(target, ids);
  const nameOf = (id: string) => BUILTIN_LOOKS.find((l) => l.id === id)?.name ?? imported.looks.find((l) => l.id === id)?.name ?? 'Imported look';
  const choose = (id: string | null) => {
    const next = { ...p };
    if (id) next.look = { id, ...(current?.amount !== undefined ? { amount: current.amount } : {}) };
    else delete next.look;
    target.set(next, id ? `${target.name}: ${nameOf(id)} look` : `${target.name}: no look`);
  };
  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    const look = await imported.add(file);
    if (look) choose(look.id);
  };
  const info = current ? imported.looks.find((l) => l.id === current.id) : undefined;
  if (current) lutNow(current.id);
  return (
    <Section title="Look" aside={
      <button type="button" className={TOOL_BTN} disabled={imported.busy} onClick={() => input.current?.click()} data-testid="picture-look-import">
        <Upload size={14} aria-hidden /> {imported.busy ? 'Importing…' : 'Import .cube'}
      </button>
    }>
      <input ref={input} type="file" accept=".cube" className="hidden" data-testid="picture-look-file" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ''; }} />
      <div role="group" aria-label="Looks" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        <Swatch id="none" name="None" on={!current} thumb={thumbs.none} onPick={() => choose(null)} />
        {BUILTIN_LOOKS.map((l) => <Swatch key={l.id} id={l.id} name={l.name} on={current?.id === l.id} thumb={thumbs[l.id]} onPick={() => choose(l.id)} />)}
        {imported.looks.map((l) => <Swatch key={l.id} id={l.id} name={l.name} on={current?.id === l.id} thumb={thumbs[l.id]} onPick={() => choose(l.id)} onRemove={current?.id === l.id ? undefined : () => void imported.remove(l)} />)}
      </div>
      {current && (
        <SliderRow label="Intensity" testId="picture-look-amount" value={amountOf(current)} min={0} max={1} step={0.01} show={percent}
          onChange={(v) => target.preview({ ...p, look: { ...current, amount: v } })} onDone={() => target.settle(`${target.name}: look intensity`)}
          onReset={() => target.set({ ...p, look: { id: current.id } }, `${target.name}: look intensity`)} />
      )}
      {info?.forLog && <p className="text-[12px] text-[#4A4E55]">This LUT looks made for log footage. On a normal camera try a lower intensity.</p>}
      {current && lutMissing(current.id) && <p className="text-[12px] text-[#4A4E55]">This look’s file is gone. Choose another look.</p>}
    </Section>
  );
}
