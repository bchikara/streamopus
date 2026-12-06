'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { TRANSFORM_ITEMS, type TransformAction } from './transform';

/**
 * Right-click menu for a source, on the canvas or in the list (Streamlabs'
 * EditMenu: Copy, Paste, Duplicate, Rename, Transform submenu, order, hide,
 * lock, Remove). Arrow keys move, Enter picks, Escape closes.
 */

export type MenuCommand = 'copy' | 'paste' | 'duplicate' | 'rename' | 'front' | 'forward' | 'backward' | 'back' | 'visible' | 'locked' | 'remove' | `t:${TransformAction}`;
export interface MenuState { x: number; y: number; layerId: string | null }

const ITEM = 'flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] outline-none hover:bg-[#F1F2F4] focus:bg-[#F1F2F4] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-black disabled:opacity-40 disabled:hover:bg-transparent';

export function ContextMenu({ menu, hidden, locked, canPaste, onClose, onCommand, limited = false }: {
  /** A producer who may only arrange: order and show or hide only (lib/stage/producerLimits.ts). */
  limited?: boolean;
  menu: MenuState | null; hidden: boolean; locked: boolean; canPaste: boolean; onClose: () => void; onCommand: (c: MenuCommand) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [sub, setSub] = useState(false);
  // The parent hands a new onClose each render; read it through a ref so a re-render does not re-run the open effect.
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!menu) return;
    const onClose = () => close.current();
    setSub(false);
    // Back to what had focus (the source row or canvas) when the menu closes, so keyboard users keep their place.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = ref.current;
    root?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true);
      const active = document.activeElement;
      if (opener?.isConnected && (!active || active === document.body || (root?.contains(active) ?? false))) opener.focus({ preventScroll: true });
    };
  }, [menu]);
  if (!menu) return null;
  const has = menu.layerId !== null;
  const run = (c: MenuCommand) => { onCommand(c); onClose(); };
  const left = Math.min(menu.x, window.innerWidth - 240), top = Math.min(menu.y, window.innerHeight - 420);
  const Item = ({ c, label, kbd, off }: { c: MenuCommand; label: string; kbd?: string; off?: boolean }) => (
    <button type="button" role="menuitem" disabled={off} onClick={() => run(c)} className={ITEM}><span className="flex-1">{label}</span>{kbd && <kbd className="font-sans text-[12px] text-[#6B6F76]">{kbd}</kbd>}</button>
  );
  return (
    <div ref={ref} role="menu" aria-label="Source actions" style={{ left, top }} className="fixed z-50 w-[220px] rounded-[12px] border-2 border-black bg-white p-1 shadow-[0_4px_0_0_#000]">
      {!limited && (
        <>
          <Item c="copy" label="Copy" kbd="⌘C" off={!has} />
          <Item c="paste" label="Paste" kbd="⌘V" off={!canPaste} />
          <Item c="duplicate" label="Duplicate" kbd="⌘D" off={!has} />
          <Item c="rename" label="Rename" off={!has} />
        </>
      )}
      {has && !limited && (
        <div className="relative" onMouseEnter={() => setSub(true)} onMouseLeave={() => setSub(false)}>
          <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub} onClick={() => setSub((v) => !v)} onKeyDown={(e) => { if (e.key === 'ArrowRight') { setSub(true); window.setTimeout(() => ref.current?.querySelector<HTMLButtonElement>('[aria-label="Transform"] button:not(:disabled)')?.focus(), 0); } }} className={ITEM}><span className="flex-1">Transform</span><ChevronRight size={14} aria-hidden /></button>
          {sub && (
            <div role="menu" aria-label="Transform" onKeyDown={(e) => { if (e.key === 'ArrowLeft') { e.stopPropagation(); setSub(false); ref.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus(); } }} className={`absolute w-[230px] rounded-[12px] border-2 border-black bg-white p-1 shadow-[0_4px_0_0_#000] ${left > window.innerWidth - 480 ? 'right-full mr-1' : 'left-full ml-1'} ${top + 520 > window.innerHeight ? 'bottom-0' : 'top-0'}`}>
              {TRANSFORM_ITEMS.map((t) => <Item key={t.action} c={`t:${t.action}`} label={t.label} off={locked} />)}
            </div>
          )}
        </div>
      )}
      {!limited && <div className="my-1 h-px bg-[#E3E5E8]" />}
      <Item c="front" label="Bring to front" off={!has} />
      <Item c="forward" label="Bring forward" off={!has} />
      <Item c="backward" label="Send backward" off={!has} />
      <Item c="back" label="Send to back" off={!has} />
      <div className="my-1 h-px bg-[#E3E5E8]" />
      <Item c="visible" label={hidden ? 'Show' : 'Hide'} off={!has} />
      {!limited && <Item c="locked" label={locked ? 'Unlock' : 'Lock'} off={!has} />}
      {!limited && <Item c="remove" label="Remove" kbd="Del" off={!has} />}
    </div>
  );
}
