'use client';

import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { ChevronDown } from 'lucide-react';

import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { recordingModeStore, useAudioOnly } from '@/lib/studio/recordingModeStore';
import { programRecordingStore, useProgramRecordingOn } from '@/lib/studio/programRecordingStore';
import { countdownSetting, DEFAULT_COUNTDOWN_SEC, useCountdownSeconds } from '@/lib/studio/countdownSetting';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { resolveUserId, resolveUserName } from '@/lib/auth/user';
import { WhatIsRecorded } from '@/components/studio/RecordSelection';

/**
 * Recording options beside the Record button: "Also save the finished show"
 * (backend services/programRecording.ts). Pattern from Zoom's and Meet's record
 * menus and Riverside's recording settings: a small caret on the record control
 * opens what will be captured, the main button stays one click. Saved on the
 * session, so it holds for every take of the show; a change made mid-take
 * applies from the next take, which the menu says.
 *
 * "Audio only" lives here too (Riverside keeps "Recording type" in the studio's
 * recording settings; Zencastr and Descript Rooms offer "record audio, show
 * video", which is what podcasters asked Descript for: cameras on to see each
 * other, only sound saved). One switch for the whole session, locked during a
 * take so a take is never half one mode and half the other.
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
  const on = useProgramRecordingOn(sessionId);
  const setOn = (next: boolean) => programRecordingStore.set(sessionId, next);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    void api.get<never>(`/api/sessions/${sessionId}/record-program`).then((r) => {
      const res = r as SettingResponse;
      if (live && res.success) programRecordingStore.set(sessionId, Boolean(res.recordProgram));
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

function useAudioOnlySwitch(sessionId: string, onShowToast: Toast) {
  const on = useAudioOnly();
  const [saving, setSaving] = useState(false);
  const change = async (next: boolean) => {
    recordingModeStore.flip(next);
    setSaving(true);
    const res = (await api.put<never>(`/api/sessions/${sessionId}/recording-mode`, { audioOnly: next })) as { success: boolean; message?: string };
    setSaving(false);
    if (!res.success) {
      recordingModeStore.set(!next);
      logger.warn('[RecordOptions] could not change the recording mode', { message: res.message });
      onShowToast('error', res.message || 'Could not change the recording mode');
    }
  };
  return { on, saving, change };
}

function SwitchRow(p: { title: string; note: string; on: boolean; disabled: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className={`flex items-start gap-3 ${p.disabled ? 'cursor-default' : 'cursor-pointer'}`}>
      <span className="flex-1">
        <span className="block text-[14px] font-semibold">{p.title}</span>
        <span className="mt-0.5 block text-[13px] text-[#4A4E55]">{p.note}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={p.on}
        aria-label={p.title}
        disabled={p.disabled}
        onClick={() => p.onChange(!p.on)}
        className={`relative mt-0.5 h-6 w-10 shrink-0 rounded-full border-[1.5px] border-black transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black disabled:opacity-60 ${p.on ? 'bg-[#C7F000]' : 'bg-white'}`}
      >
        <span className={`absolute top-[3px] h-[15px] w-[15px] rounded-full bg-black transition-[left] ${p.on ? 'left-[19px]' : 'left-[3px]'}`} />
      </button>
    </label>
  );
}

export function RecordOptions({ sessionId, isRecording, socket, onShowToast }: RecordOptionsProps) {
  const [open, setOpen] = useState(false);
  const { on, saving, change } = useRecordProgram(sessionId, onShowToast);
  const audio = useAudioOnlySwitch(sessionId, onShowToast);
  const countdown = useCountdownSeconds();
  const boxRef = useRef<HTMLDivElement>(null);
  const panel = useFocusScope<HTMLDivElement>(open, () => setOpen(false), { trap: false });
  const { user } = useUserProfile();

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
    // Escape, focus in and focus back to the button: useFocusScope (docs/ACCESSIBILITY.md).
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Recording options"
        title="Recording options"
        className="grid h-9 w-9 max-sm:h-11 max-sm:w-11 place-items-center rounded-full border-[1.5px] border-black/15 bg-white text-black transition-colors hover:border-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
      >
        <ChevronDown className="w-4 h-4" />
      </button>
      {open && (
        <div ref={panel} role="dialog" aria-label="Recording options" className="absolute bottom-full left-0 z-50 mb-3 max-h-[75vh] w-80 overflow-y-auto rounded-[16px] border-2 border-black bg-white p-4 text-black shadow-[0_4px_0_0_#000] max-sm:fixed max-sm:inset-x-3 max-sm:bottom-[calc(max(env(safe-area-inset-bottom),12px)+76px)] max-sm:mb-0 max-sm:max-h-[60dvh] max-sm:w-auto max-sm:overflow-y-auto">
          <p className="mb-1 text-[14px] font-semibold">Every take saves</p>
          <p className="mb-4 text-[13px] text-[#4A4E55]">
            {audio.on ? 'Each person\u2019s mic as their own audio file. No cameras or screens.' : 'Each person\u2019s camera and mic as their own track.'}
          </p>
          <div className="space-y-4">
            <SwitchRow
              title="Audio only"
              note="For podcasts. Cameras can stay on so you see each other, but only sound is recorded. Smaller files, faster to save."
              on={audio.on}
              disabled={audio.saving || isRecording}
              onChange={(next) => void audio.change(next)}
            />
            <SwitchRow
              title="Countdown before recording"
              note={`${DEFAULT_COUNTDOWN_SEC}, 2, 1 on everyone\u2019s screen when you press Record, so nobody is caught mid-sentence. You can cancel it.`}
              on={countdown > 0}
              disabled={false}
              onChange={(next) => countdownSetting.set(next ? DEFAULT_COUNTDOWN_SEC : 0)}
            />
            <SwitchRow
              title="Also save the finished show"
              note={audio.on ? 'Not made in audio only: the finished show is a video.' : 'One video exactly as viewers see it, with scenes, layouts, name tags and your brand.'}
              on={on && !audio.on}
              disabled={saving || audio.on}
              onChange={(next) => void change(next)}
            />
          </div>
          {audio.on && <p className="mt-3 text-[13px] text-[#4A4E55]">Want uncompressed WAV files too? Pick Lossless under Settings, Audio.</p>}
          {isRecording && <p className="mt-3 text-[13px] text-[#4A4E55]">Audio only is locked during a take. Other changes apply from your next take.</p>}
          <WhatIsRecorded socket={socket} sessionId={sessionId} isRecording={isRecording} meId={resolveUserId(user) ?? null} meName={resolveUserName(user, 'You')} />
        </div>
      )}
    </div>
  );
}
