'use client';

import { useEffect, useState } from 'react';
import { ImageIcon } from 'lucide-react';
import { setHold, spoken } from '@/lib/edit/doc';
import { clampFreeze, MAX_FREEZE_SEC, MIN_FREEZE_SEC } from '@/lib/edit/clipTime';
import { EASE_LABEL, EASES, type Ease } from '@/lib/edit/keyframes';
import { setImageEase, setImageLook, setKenBurns } from '@/lib/edit/images';
import { CHECKBOX, FOCUS, MENU } from '@/components/tape/ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import type { Editor } from '../editor';
import { imageTarget, imageUi, useEditingImage, type ImageTarget } from './imageUi';

/**
 * The image clip's settings in the timeline toolbar, next to Speed (the same small panel that never blocks
 * the edit). Fit shows the whole picture, Fill crops it to the canvas (iMovie's Fit and Crop to Fill; CapCut
 * and Clipchamp place a picture whole, so Fit is where it starts). Ken Burns is off until turned on (iMovie
 * turns it on for every photo and its users ask how to stop it); on, it starts as a gentle push in, and
 * "Set start and end" shows iMovie's Start and End boxes on the preview. Length is the clip's own, also
 * dragged on the timeline like a freeze frame.
 */

const TOOL = `inline-flex h-8 items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 text-[13px] font-medium hover:bg-[#F6F7F8] aria-expanded:bg-black aria-expanded:text-white ${FOCUS}`;
const PILL = `rounded-full border-[1.5px] border-black px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;
const FIELD = `w-16 rounded-[10px] border-[1.5px] border-black px-2 py-1 text-[13px] tabular-nums outline-none ${FOCUS}`;

function Length({ editor, t }: { editor: Editor; t: ImageTarget }) {
  const [text, setText] = useState(String(t.len));
  useEffect(() => setText(String(t.len)), [t.len]);
  const send = () => {
    const v = Number(text);
    const next = Number.isFinite(v) && v > 0 ? setHold(editor.store.doc, t.clip.id, clampFreeze(v)) : null;
    if (next) editor.store.commit(next, `Image ${spoken(clampFreeze(v))}`); else setText(String(t.len));
  };
  return (
    <label className="flex items-center gap-2 text-[13px]">
      <span className="font-medium">Length</span>
      <input type="number" inputMode="decimal" min={MIN_FREEZE_SEC} max={MAX_FREEZE_SEC} step={0.5} value={text} aria-label="Image clip length in seconds" className={FIELD}
        onChange={(e) => setText(e.target.value)} onBlur={send} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} />
      <span>s</span>
    </label>
  );
}

function Panel({ editor, t, onClose }: { editor: Editor; t: ImageTarget; onClose: () => void }) {
  const ref = useFocusScope<HTMLDivElement>(true, onClose, { trap: false });
  const editing = useEditingImage();
  useEffect(() => {
    const away = (e: PointerEvent) => { const el = e.target as HTMLElement; if (!ref.current?.contains(el) && !el.closest('[data-testid="edit-image"]') && !el.closest('[data-testid="kb-editor"]')) onClose(); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [onClose, ref]);
  const { store } = editor;
  const look = t.clip.image;
  const kb = Boolean(look?.to);
  const commit = (next: ReturnType<typeof setImageLook>, label: string) => { if (next) store.commit(next, label); };
  const frame = () => { editor.select({ kind: 'clip', id: t.clip.id }); editor.player.seek(t.from); imageUi.edit(editing === t.clip.id ? null : t.clip.id); };
  return (
    <div ref={ref} role="dialog" aria-label="Image" data-testid="image-panel"
      className={`${MENU} absolute left-0 top-10 z-40 w-[284px] space-y-2.5 !p-3`}>
      <p className="truncate text-[12px] text-[#4A4E55]">{t.source.title}</p>
      <div role="group" aria-label="How the picture fits" className="flex gap-1.5">
        <button type="button" aria-pressed={!look?.fill} onClick={() => commit(setImageLook(store.doc, t.clip.id, { fill: null }), 'Image: fit')} className={PILL} title="Show the whole picture">Fit</button>
        <button type="button" aria-pressed={Boolean(look?.fill)} onClick={() => commit(setImageLook(store.doc, t.clip.id, { fill: true }), 'Image: fill')} className={PILL} title="Crop the picture to fill the canvas">Fill</button>
      </div>
      <Length editor={editor} t={t} />
      <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" data-testid="kb-toggle" checked={kb} onChange={(e) => commit(setKenBurns(store.doc, t.clip.id, e.target.checked), e.target.checked ? 'Ken Burns on' : 'Ken Burns off')} className={`${CHECKBOX} mt-0.5`} />
        <span><span className="font-medium">Ken Burns</span><span className="block text-[12px] text-[#4A4E55]">A slow pan and zoom from a start to an end framing.</span></span>
      </label>
      {kb && (
        <label className="flex items-center gap-2 text-[13px]">
          <span className="font-medium">Easing</span>
          <select value={look?.ease ?? 'linear'} aria-label="Ken Burns easing" onChange={(e) => commit(setImageEase(store.doc, t.clip.id, e.target.value as Ease), 'Ken Burns easing')} className={`min-w-0 flex-1 rounded-[10px] border-[1.5px] border-black bg-white px-2 py-1 text-[13px] ${FOCUS}`}>
            {EASES.map((k) => <option key={k} value={k}>{EASE_LABEL[k]}</option>)}
          </select>
        </label>
      )}
      <button type="button" data-testid="kb-frame" aria-pressed={editing === t.clip.id} onClick={frame} className={`${PILL} w-full`}>{kb ? 'Set start and end' : 'Frame the picture'}</button>
    </div>
  );
}

/** The Image button (shown when the selected clip, or the clip at the playhead, is a picture) with its panel. */
export function ImageTools({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const t = imageTarget(editor);
  // Leaving the picture (another clip selected, the clip deleted) puts the boxes away.
  const editing = useEditingImage();
  useEffect(() => { if (editing && (!t || t.clip.id !== editing)) imageUi.edit(null); }, [editing, t]);
  if (!t) return null;
  return (
    <div className="relative">
      <button type="button" data-testid="edit-image" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)} title="Fit or fill, Ken Burns and length of this picture" className={TOOL}>
        <ImageIcon size={14} aria-hidden /> Image
      </button>
      {open && <Panel editor={editor} t={t} onClose={() => setOpen(false)} />}
    </div>
  );
}
