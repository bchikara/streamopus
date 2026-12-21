'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import Link from 'next/link';
import type { Socket } from 'socket.io-client';
import { Modal } from '@/components/cue/Modal';
import { comboOf } from '@/lib/edit/keymap';
import { useKeyset, type Keymap } from '@/lib/keys/useKeyset';
import { STUDIO_ACTIONS, STUDIO_FIXED } from '@/lib/studio/studioKeymap';

/**
 * Studio keyboard shortcuts and marking moments.
 *
 * Shortcuts are single keys, ignored while typing, the pattern of Riverside's
 * studio and Discord: M mic, V camera, hold Space to talk while muted (Zoom,
 * Meet), ? for the list. There is deliberately no key for leaving or ending.
 * A key a scene uses as its hotkey (set in the scene editor) keeps switching
 * scenes instead.
 *
 * Marking (Riverside "Mark clip", OBS chapter markers): K, or the Mark button
 * beside Stop, flags the current moment of the take for the host and
 * producers. The server stamps the time (backend socket/handlers/markerHandlers).
 * Marks show in the Library and guide clips and chapters later.
 *
 * The keys are the person's own (Settings > Keyboard shortcuts, kept on their
 * account: lib/studio/studioKeymap.ts, lib/keys/useKeyset.ts); every tooltip
 * and the list here show their binding.
 */

/** Fired on window by the dock's More menu to open the list. */
export const SHORTCUTS_EVENT = 'cue:shortcuts';

/** The person's studio keys (bindings, lookup, `hint` for tooltips). */
export const useStudioKeys = (): Keymap => useKeyset('studio', STUDIO_ACTIONS);

/** "Mute your mic (M)", or the words alone when the action has no key. */
export const withKey = (words: string, key: string): string => (key ? `${words} (${key})` : words);

interface Mark { id: string; atMs: number; by?: string }

const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const typing = (e: KeyboardEvent) => Boolean((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], dialog'));

/** The marks of the take being recorded: count for the button, add and undo. */
export function useMarks({ socket, sessionId, isRecording, canRun, userId, notify }: {
  socket: Socket | null | undefined; sessionId: string; isRecording: boolean; canRun: boolean; userId?: string;
  notify: (type: 'success' | 'info' | 'warning', message: string) => void;
}) {
  const [count, setCount] = useState(0);
  const mine = useRef<Mark[]>([]);
  const notifyRef = useRef(notify); notifyRef.current = notify;
  const undoKey = useRef(''); undoKey.current = useStudioKeys().hint('studio.unmark');

  useEffect(() => { if (!isRecording) { setCount(0); mine.current = []; } }, [isRecording]);

  useEffect(() => {
    if (!socket || !canRun) return;
    const added = (m: Mark & { sessionId: string; count: number }) => {
      if (m.sessionId !== sessionId) return;
      setCount(m.count);
      if (m.by === userId) { mine.current.push(m); notifyRef.current('success', `Marked ${clock(m.atMs)}.${undoKey.current ? ` ${undoKey.current} takes it back.` : ''}`); }
    };
    const removed = (m: { sessionId: string; id: string; count: number }) => {
      if (m.sessionId !== sessionId) return;
      setCount(m.count);
      if (mine.current.some((x) => x.id === m.id)) { mine.current = mine.current.filter((x) => x.id !== m.id); notifyRef.current('info', 'Mark removed'); }
    };
    const refused = (m: { sessionId: string; message: string }) => { if (m.sessionId === sessionId) notifyRef.current('warning', m.message); };
    socket.on('marker-added', added); socket.on('marker-removed', removed); socket.on('marker-refused', refused);
    return () => { socket.off('marker-added', added); socket.off('marker-removed', removed); socket.off('marker-refused', refused); };
  }, [socket, sessionId, canRun, userId]);

  const mark = () => { if (canRun) socket?.emit('marker:add', { sessionId }); };
  const undo = () => { const last = mine.current[mine.current.length - 1]; if (last) socket?.emit('marker:remove', { sessionId, id: last.id }); };
  return { count, mark, undo };
}

interface Props {
  isMicOn: boolean;
  toggleMic: () => void;
  toggleCamera: () => void;
  /** Guests and producers; the host has no hand to raise. */
  toggleRaiseHand?: () => void;
  /** Host and producers while recording. */
  mark?: () => void;
  undoMark?: () => void;
  /** Keys taken by scene hotkeys. */
  sceneKeys: string[];
  /** More keys handled elsewhere (the Show panel's), listed here too. */
  extraRows?: Array<[string, string]>;
  /** Producers: the mic is push-to-talk only (hold Space), and there is no camera, so M and V do nothing. */
  pushToTalkOnly?: boolean;
}

type Live = Omit<Props, 'extraRows'> & { lookup: Map<string, string> };

/** What each studio action does for this person (absent: not theirs, e.g. no camera for a producer). */
function actionRunner(c: Omit<Props, 'extraRows'>, open: () => void): Record<string, (() => void) | undefined> {
  return {
    'studio.mic': c.pushToTalkOnly ? undefined : c.toggleMic,
    'studio.camera': c.pushToTalkOnly ? undefined : c.toggleCamera,
    'studio.hand': c.toggleRaiseHand,
    'studio.mark': c.mark,
    'studio.unmark': c.mark ? c.undoMark : undefined,
    'studio.help': open,
  };
}

/** The press handler: scene keys first, Space held to talk, then the person's bindings. */
function useStudioKeyHandler(live: RefObject<Live>, open: () => void): void {
  useEffect(() => {
    // Space held while muted: the mic is on until the key comes up.
    let talking = false;
    const down = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const c = live.current;
      const bare = !e.metaKey && !e.ctrlKey && !e.altKey;
      if (bare && c.sceneKeys.includes(e.key.toLowerCase())) return;
      if (bare && e.code === 'Space') {
        // On a focused button Space presses that button, as everywhere else.
        if ((e.target as HTMLElement | null)?.closest?.('button, a, [role="button"], [role="tab"], [role="menuitem"]')) return;
        e.preventDefault();
        if (!e.repeat && !c.isMicOn && !talking) { talking = true; c.toggleMic(); }
        return;
      }
      if (e.repeat) return;
      const combo = comboOf(e);
      const action = combo ? c.lookup.get(combo) : undefined;
      const run = action ? actionRunner(c, open)[action] : undefined;
      if (run) { e.preventDefault(); run(); }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !talking) return;
      talking = false;
      if (live.current.isMicOn) live.current.toggleMic();
    };
    const blur = () => { if (talking) { talking = false; if (live.current.isMicOn) live.current.toggleMic(); } };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur); window.addEventListener(SHORTCUTS_EVENT, open);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); window.removeEventListener(SHORTCUTS_EVENT, open); };
  }, [live, open]);
}

export function StudioShortcuts({ isMicOn, toggleMic, toggleCamera, toggleRaiseHand, mark, undoMark, sceneKeys, extraRows = [], pushToTalkOnly = false }: Props) {
  const [open, setOpen] = useState(false);
  const keys = useStudioKeys();
  const live = useRef<Live>({ isMicOn, toggleMic, toggleCamera, toggleRaiseHand, mark, undoMark, sceneKeys, pushToTalkOnly, lookup: keys.lookup });
  live.current = { isMicOn, toggleMic, toggleCamera, toggleRaiseHand, mark, undoMark, sceneKeys, pushToTalkOnly, lookup: keys.lookup };
  const [show] = useState(() => () => setOpen(true));
  useStudioKeyHandler(live, show);
  const runner = actionRunner(live.current, show);
  const fixed = STUDIO_FIXED.map(([k, v]): [string, string] => [k, pushToTalkOnly ? 'Talk to the people you picked (push-to-talk)' : v]);
  const rows: Array<[string, string]> = [
    ...STUDIO_ACTIONS.filter((a) => runner[a.id]).map((a): [string, string] => [keys.hint(a.id) || 'Not set', a.label]),
    ...fixed,
    ...extraRows,
  ];
  return (
    <Modal open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts" description="They work whenever you are not typing." maxWidth="max-w-md">
      <dl data-testid="studio-shortcuts" className="tape-list divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black bg-white">
        {rows.map(([key, what]) => (
          <div key={what} className="flex items-center justify-between gap-4 px-4 py-2.5">
            <dd className="text-[14px] text-black">{what}</dd>
            <dt><kbd className="whitespace-nowrap rounded-[8px] border-[1.5px] border-black bg-[#F6F7F8] px-2 py-0.5 font-sans text-[12px] font-semibold text-black">{key}</kbd></dt>
          </div>
        ))}
      </dl>
      {sceneKeys.length > 0 && <p className="mt-3 text-[13px] text-[#4A4E55]">Keys you gave to scenes ({sceneKeys.map((k) => k.toUpperCase()).join(', ')}) switch scenes instead.</p>}
      <p className="mt-3 text-[13px] text-[#4A4E55]"><Link href="/dashboard/settings?s=shortcuts" target="_blank" className="font-semibold underline">Change keys in Settings</Link> (opens in a new tab, so you stay in the studio).</p>
    </Modal>
  );
}
