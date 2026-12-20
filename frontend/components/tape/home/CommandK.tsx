'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Search } from 'lucide-react';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { helpAnswers, matches, searchWords } from '@/lib/tools/registry';
import { askCueCommand } from '@/lib/agent/view';

/**
 * ⌘K (Raycast / Linear): every place and action in the studio by typing.
 * Opens with Cmd/Ctrl+K or /, matches every word you type against shows,
 * takes (by show, name and day) and actions; arrows move, Enter goes, Esc closes.
 * Also the help search: a question ("can Cue add subtitles?") is answered
 * first with the tools that do it (lib/tools/registry.ts helpAnswers), and the
 * question's filler words are dropped before matching (Descript asks its
 * assistant for a tool in plain words; Linear's palette matches any word).
 * Anything else typed is offered to Ask Cue, the agent ("Ask Cue: <text>",
 * lib/agent/view.ts): first when nothing matches, last otherwise (Linear
 * and Notion hand a palette query that is not a command to their AI).
 */

export interface Command { id: string; label: string; hint?: string; href?: string; run?: () => void; keywords?: string }

export interface StudioKeys { record: () => void; invite: () => void; goLive: () => void; go: (href: string) => void; openSearch: () => void; openHelp: () => void }

/** Single-key shortcuts for the home. Ignored while typing or when a modifier other than ⌘K is held. */
export function useStudioKeys(k: StudioKeys) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); k.openSearch(); return; }
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
      if (document.querySelector('[role="dialog"]')) return;
      const key = e.key.toLowerCase();
      const map: Record<string, () => void> = { r: k.record, i: k.invite, l: k.goLive, b: () => k.go('/dashboard/schedule?book=1'), '?': k.openHelp, '/': k.openSearch };
      const fn = map[key];
      if (fn) { e.preventDefault(); fn(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [k]);
}

export const SHORTCUTS: [string, string][] = [
  ['R', 'Start a take'], ['I', 'Copy a guest link'], ['L', 'Go live'], ['B', 'Book a session'],
  ['⌘K or /', 'Search shows, takes and actions'], ['J / K', 'Move through Needs you'], ['?', 'Show this list'],
];

/** The shortcut sheet behind "?": every key the home understands, in one place. */
export function ShortcutHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const panel = useFocusScope(open, onClose);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === '?') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[80] grid place-items-center bg-black/25 px-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div ref={panel} role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()} initial={{ scale: 0.97 }} animate={{ scale: 1 }} exit={{ scale: 0.97 }} className="w-full max-w-[420px] rounded-[22px] border-2 border-black bg-white p-6 shadow-[0_6px_0_0_#000]">
            <h2 className="font-tape-display text-[24px] font-medium">Keyboard shortcuts</h2>
            <dl className="mt-4 divide-y divide-[#E3E5E8]">
              {SHORTCUTS.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between py-2.5 text-[15px]">
                  <dt>{v}</dt>
                  <dd><kbd className="rounded-md border border-[#C9CDD2] px-2 py-0.5 text-[13px] font-medium">{k}</kbd></dd>
                </div>
              ))}
            </dl>
            <button type="button" onClick={onClose} className="mt-5 w-full rounded-full bg-black py-2.5 text-[15px] font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">Got it</button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function CommandK({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: Command[] }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useMemo(() => {
    const words = searchWords(q);
    const answers: Command[] = helpAnswers(q);
    const hit = commands.filter((c) => matches(`${c.label} ${c.hint ?? ''} ${c.keywords ?? ''}`, words) && !answers.some((a) => a.href === c.href));
    const found = [...answers, ...hit].slice(0, 10);
    const ask = askCueCommand(q, found.length);
    if (!ask) return found;
    return found.length ? [...found.slice(0, 9), ask] : [ask];
  }, [commands, q]);
  useEffect(() => { if (open) { setQ(''); setI(0); setTimeout(() => input.current?.focus(), 10); } }, [open]);
  const panel = useFocusScope(open, onClose);
  const go = (c?: Command) => { if (!c) return; onClose(); if (c.run) c.run(); else if (c.href) router.push(c.href); };
  // Combobox pattern (WAI-ARIA APG): focus stays in the field, the highlighted option is announced.
  const active = list[i] ? `cmdk-opt-${i}` : undefined;
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/25 px-4 pt-[14vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div
            ref={panel}
            role="dialog" aria-modal="true" aria-label="Go anywhere in your studio"
            className="w-full max-w-[560px] overflow-hidden rounded-[22px] border-2 border-black bg-white shadow-[0_6px_0_0_#000]"
            initial={{ y: -8, scale: 0.98 }} animate={{ y: 0, scale: 1 }} exit={{ y: -8, scale: 0.98 }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(list.length - 1, x + 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
              if (e.key === 'Enter') { e.preventDefault(); go(list[i]); }
            }}
          >
            <label className="flex items-center gap-3 border-b border-[#E3E5E8] px-5 py-4">
              <Search size={18} aria-hidden className="text-[#6B6F76]" />
              <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} placeholder="Find a show or a take, or ask what Cue can do"
                role="combobox" aria-label="Go anywhere in your studio" aria-expanded={list.length > 0} aria-controls="cmdk-list" aria-autocomplete="list" aria-activedescendant={active}
                className="w-full bg-transparent text-[17px] outline-none placeholder:text-[#6B6F76]" />
              <kbd aria-hidden className="rounded-md border border-[#C9CDD2] px-1.5 text-[12px] text-[#6B6F76]">esc</kbd>
            </label>
            <ul id="cmdk-list" aria-label="Results" className="max-h-[50vh] overflow-y-auto p-2" role="listbox">
              {list.length ? list.map((c, k) => (
                <li key={c.id} id={`cmdk-opt-${k}`} role="option" aria-selected={k === i}>
                  <button type="button" tabIndex={-1} onMouseEnter={() => setI(k)} onClick={() => go(c)} className={`flex w-full items-center justify-between rounded-[12px] px-3 py-2.5 text-left text-[15px] ${k === i ? 'bg-black text-white' : ''}`}>
                    <span className="truncate">{c.label}</span>
                    {c.hint && <span className={`ml-3 shrink-0 text-[13px] ${k === i ? 'text-white/60' : 'text-[#6B6F76]'}`}>{c.hint}</span>}
                  </button>
                </li>
              )) : <li role="option" aria-selected={false} aria-disabled="true" className="px-3 py-3 text-[15px] text-[#6B6F76]">Nothing matches. Try a show name, or type what you want Cue to do.</li>}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
