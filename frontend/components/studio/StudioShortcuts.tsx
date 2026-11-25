'use client';

import { useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { Modal } from '@/components/cue/Modal';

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
 */

/** Fired on window by the dock's More menu to open the list. */
export const SHORTCUTS_EVENT = 'cue:shortcuts';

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

  useEffect(() => { if (!isRecording) { setCount(0); mine.current = []; } }, [isRecording]);

  useEffect(() => {
    if (!socket || !canRun) return;
    const added = (m: Mark & { sessionId: string; count: number }) => {
      if (m.sessionId !== sessionId) return;
      setCount(m.count);
      if (m.by === userId) { mine.current.push(m); notifyRef.current('success', `Marked ${clock(m.atMs)}. Shift+K takes it back.`); }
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

export function StudioShortcuts({ isMicOn, toggleMic, toggleCamera, toggleRaiseHand, mark, undoMark, sceneKeys, extraRows = [], pushToTalkOnly = false }: Props) {
  const [open, setOpen] = useState(false);
  const live = useRef({ isMicOn, toggleMic, toggleCamera, toggleRaiseHand, mark, undoMark, sceneKeys, pushToTalkOnly });
  live.current = { isMicOn, toggleMic, toggleCamera, toggleRaiseHand, mark, undoMark, sceneKeys, pushToTalkOnly };

  useEffect(() => {
    // Space held while muted: the mic is on until the key comes up.
    let talking = false;
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return;
      const c = live.current;
      const key = e.key.toLowerCase();
      if (c.sceneKeys.includes(key)) return;
      if (e.key === '?') { e.preventDefault(); setOpen(true); return; }
      if (e.code === 'Space') {
        // On a focused button Space presses that button, as everywhere else.
        if ((e.target as HTMLElement | null)?.closest?.('button, a, [role="button"], [role="tab"], [role="menuitem"]')) return;
        e.preventDefault();
        if (!e.repeat && !c.isMicOn && !talking) { talking = true; c.toggleMic(); }
        return;
      }
      if (e.repeat) return;
      if (key === 'm' && !c.pushToTalkOnly) { e.preventDefault(); c.toggleMic(); }
      else if (key === 'v' && !c.pushToTalkOnly) { e.preventDefault(); c.toggleCamera(); }
      else if (key === 'h' && c.toggleRaiseHand) { e.preventDefault(); c.toggleRaiseHand(); }
      else if (key === 'k' && c.mark) { e.preventDefault(); if (e.shiftKey) c.undoMark?.(); else c.mark(); }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !talking) return;
      talking = false;
      if (live.current.isMicOn) live.current.toggleMic();
    };
    const blur = () => { if (talking) { talking = false; if (live.current.isMicOn) live.current.toggleMic(); } };
    const show = () => setOpen(true);
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur); window.addEventListener(SHORTCUTS_EVENT, show);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); window.removeEventListener(SHORTCUTS_EVENT, show); };
  }, []);

  const rows: Array<[string, string]> = [
    ...(pushToTalkOnly ? [['Space (hold)', 'Talk to the people you picked (push-to-talk)']] as Array<[string, string]> : [
      ['M', 'Mute or unmute your mic'],
      ['V', 'Turn your camera on or off'],
      ['Space (hold)', 'Talk while muted'],
    ] as Array<[string, string]>),
    ...(toggleRaiseHand ? [['H', 'Raise or lower your hand'] as [string, string]] : []),
    ...(mark ? [['K', 'Mark this moment of the recording'], ['Shift + K', 'Take back your last mark']] as Array<[string, string]> : []),
    ...extraRows,
    ['?', 'Show this list'],
  ];
  return (
    <Modal open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts" description="They work whenever you are not typing." maxWidth="max-w-md">
      <dl className="divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black bg-white">
        {rows.map(([key, what]) => (
          <div key={key} className="flex items-center justify-between gap-4 px-4 py-2.5">
            <dd className="text-[14px] text-black">{what}</dd>
            <dt><kbd className="whitespace-nowrap rounded-[8px] border-[1.5px] border-black bg-[#F6F7F8] px-2 py-0.5 font-sans text-[12px] font-semibold text-black">{key}</kbd></dt>
          </div>
        ))}
      </dl>
      {sceneKeys.length > 0 && <p className="mt-3 text-[13px] text-[#4A4E55]">Keys you gave to scenes ({sceneKeys.map((k) => k.toUpperCase()).join(', ')}) switch scenes instead.</p>}
    </Modal>
  );
}
