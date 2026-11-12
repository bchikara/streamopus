'use client';

import { useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { ChevronDown } from 'lucide-react';

import { api } from '@/lib/api';
import { logger } from '@/lib/logger';

/**
 * Recording options beside the Record button: "Also save the finished show"
 * (backend services/programRecording.ts). Pattern from Zoom's and Meet's record
 * menus and Riverside's recording settings: a small caret on the record control
 * opens what will be captured, the main button stays one click. Saved on the
 * session, so it holds for every take of the show; a change made mid-take
 * applies from the next take, which the menu says.
 */

type SettingResponse = { success: boolean; recordProgram?: boolean; message?: string };
type ProgramEvent = { sessionId: string; state: 'on' | 'failed'; reason?: string };
type Toast = (type: 'success' | 'error' | 'info' | 'warning', message: string, duration?: number) => void;

interface RecordOptionsProps {
  sessionId: string;
  isRecording: boolean;
  socket: Socket | null;
  onShowToast: Toast;
}

function useRecordProgram(sessionId: string, onShowToast: Toast) {
  const [on, setOn] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    void api.get<never>(`/api/sessions/${sessionId}/record-program`).then((r) => {
      const res = r as SettingResponse;
      if (live && res.success) setOn(Boolean(res.recordProgram));
    });
    return () => { live = false; };
  }, [sessionId]);

  const change = async (next: boolean) => {
    setOn(next);
    setSaving(true);
    const res = (await api.put<never>(`/api/sessions/${sessionId}/record-program`, { recordProgram: next })) as SettingResponse;
    setSaving(false);
    if (!res.success) {
      setOn(!next);
      logger.warn('[RecordOptions] could not save', { message: res.message });
      onShowToast('error', res.message || 'Could not save the recording setting');
    }
  };
  return { on, saving, change };
}

export function RecordOptions({ sessionId, isRecording, socket, onShowToast }: RecordOptionsProps) {
  const [open, setOpen] = useState(false);
  const { on, saving, change } = useRecordProgram(sessionId, onShowToast);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!socket) return;
    const onProgram = (e: ProgramEvent) => {
      if (e.sessionId !== sessionId) return;
      if (e.state === 'failed') onShowToast('warning', `The finished show is not being saved: ${e.reason || 'unknown error'}. Everyone's own tracks are still recording.`, 8000);
      else onShowToast('info', 'Saving the finished show too', 2500);
    };
    socket.on('program-recording', onProgram);
    return () => { socket.off('program-recording', onProgram); };
  }, [socket, sessionId, onShowToast]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  return (
    <div ref={boxRef} className="relative -ml-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Recording options"
        title="Recording options"
        className="w-8 h-10 rounded-full flex items-center justify-center text-cue-muted hover:text-cue-text hover:bg-cue-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-text/40"
      >
        <ChevronDown className="w-4 h-4" />
      </button>
      {open && (
        <div role="dialog" aria-label="Recording options" className="absolute bottom-full left-0 mb-3 w-80 rounded-cue bg-cue-surface border border-cue-hair shadow-cue-panel p-4 z-50">
          <p className="text-xs font-semibold uppercase tracking-wider text-cue-faint mb-3">Every take saves</p>
          <p className="text-sm text-cue-text mb-4">Each person&apos;s camera and mic as their own track.</p>
          <label className="flex items-start gap-3 cursor-pointer">
            <span className="flex-1">
              <span className="block text-sm font-medium text-cue-text">Also save the finished show</span>
              <span className="block text-xs text-cue-muted mt-0.5">One video exactly as viewers see it, with scenes, layouts, name tags and your brand.</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              disabled={saving}
              onClick={() => void change(!on)}
              className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-text/40 disabled:opacity-60 ${on ? 'bg-cue-lime' : 'bg-cue-press'}`}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full transition-all ${on ? 'left-[22px] bg-cue-bg' : 'left-0.5 bg-white'}`} />
            </button>
          </label>
          {isRecording && <p className="text-xs text-cue-muted mt-3">Changes apply from your next take.</p>}
        </div>
      )}
    </div>
  );
}
