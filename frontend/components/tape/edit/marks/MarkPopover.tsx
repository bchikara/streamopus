'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trash2 } from 'lucide-react';
import { MARKER_COLORS } from '@/lib/edit/markers';
import type { MarkerColor } from '@/lib/edit/doc';
import { BTN_SECONDARY, FOCUS, INPUT, MENU } from '@/components/tape/ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';

/**
 * Naming, colouring and deleting one marker or chapter, in place under it.
 * Final Cut's marker popover (press M on a marker): small, beside the thing it
 * edits, Enter saves and Esc closes. Not Premiere's modal marker dialog, which
 * its users ask to turn off because it interrupts every M press; here the
 * popover opens only on Enter or a double click, never on adding.
 */

export interface PopoverTarget { kind: 'marker' | 'chapter'; id: string; label: string; color?: MarkerColor; sponsor?: boolean; anchor: DOMRect; time: string }

export function MarkPopover({ target, onRename, onColor, onSponsor, onDelete, onClose }: {
  target: PopoverTarget; onRename: (label: string) => void; onColor: (c: MarkerColor) => void; onSponsor?: (on: boolean) => void; onDelete: () => void; onClose: () => void;
}) {
  const ref = useFocusScope<HTMLDivElement>(true, onClose, { trap: false });
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(target.label);
  useEffect(() => {
    input.current?.select();
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [onClose, ref]);
  const save = () => { if (name.trim() && name.trim() !== target.label) onRename(name); };
  const left = Math.max(8, Math.min(target.anchor.left - 20, window.innerWidth - 268));
  const below = target.anchor.bottom + 6;
  const top = below + 190 > window.innerHeight ? Math.max(8, target.anchor.top - 196) : below;
  const what = target.kind === 'marker' ? 'marker' : 'chapter';
  return createPortal(
    <div ref={ref} role="dialog" aria-label={`Edit ${what} ${target.label}`} data-testid="edit-mark-popover"
      className={`${MENU} fixed z-50 w-[260px] !p-3`} style={{ left, top }}>
      <form onSubmit={(e) => { e.preventDefault(); save(); onClose(); }}>
        <label className="block text-[12px] font-medium text-[#4A4E55]" htmlFor="mark-name">{target.kind === 'marker' ? 'Marker' : 'Chapter'} at {target.time}</label>
        <input id="mark-name" ref={input} value={name} maxLength={target.kind === 'marker' ? 120 : 100} onChange={(e) => setName(e.target.value)} onBlur={save} className={`${INPUT} mt-1 !py-1.5 !text-[14px]`} />
      </form>
      {target.kind === 'marker' && (
        <div role="radiogroup" aria-label="Colour" className="mt-2.5 flex gap-1.5">
          {MARKER_COLORS.map((c) => (
            <button key={c.id} type="button" role="radio" aria-checked={(target.color ?? 'lime') === c.id} aria-label={c.name} title={c.name} onClick={() => onColor(c.id)}
              className={`h-6 w-6 rounded-full border-[1.5px] border-black aria-checked:shadow-[0_0_0_2px_#fff,0_0_0_3.5px_#000] ${FOCUS}`} style={{ background: c.hex }} />
          ))}
        </div>
      )}
      {target.kind === 'marker' && onSponsor && (
        // YouTube Studio's "includes paid promotion" box, kept on the moment itself: posts of an export with a sponsor read say #ad.
        <label className="mt-2.5 flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={Boolean(target.sponsor)} onChange={(e) => onSponsor(e.target.checked)} className="h-4 w-4 accent-black" data-sponsor-read />
          Sponsor read <span className="text-[#6B6F76]">(posts get #ad)</span>
        </label>
      )}
      {target.kind === 'chapter' && <p className="mt-2 text-[12px] text-[#6B6F76]">Chapters belong to the take: a change here shows in the Library and in every edit of it.</p>}
      <button type="button" onClick={() => { onDelete(); onClose(); }} className={`${BTN_SECONDARY} mt-3 w-full !py-1.5 !text-[13px]`}><Trash2 size={14} aria-hidden /> Delete {what}</button>
    </div>,
    document.body,
  );
}
