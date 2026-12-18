'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, PauseCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { resolveUserId } from '@/lib/auth/user';
import { resumeTake, useResumeState } from '@/lib/recording/backgroundResume';
import { takeUploadLine, type TakeUpload } from '@/lib/recording/takeUploadView';
import { BTN_DANGER_SM, BTN_PRIMARY_SM, BTN_SECONDARY } from '../ui';
import { refreshShows } from './data';

/**
 * A take whose upload has not finished, said in place on its own row (Google
 * Drive / Dropbox upload panels, Riverside's per-person upload line, Loom's
 * Retry upload): a spinner only while it really moves; paused says where it
 * can be finished, with Resume upload only in the browser that holds the
 * local copy; one that will not finish offers Keep what arrived and Remove
 * take (inline confirm, into the Trash). Words: lib/recording/takeUploadView.ts.
 */
export function TakeUploadNote({ takeId, upload, onChanged }: { takeId: string; upload: TakeUpload; onChanged?: () => void }) {
  const { user } = useUserProfile();
  const me = resolveUserId(user);
  const { local, running } = useResumeState();
  const { showToast } = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  // The safe answer is focused, as every inline delete confirm (components/tape/ui.ts).
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirm) keepRef.current?.focus(); }, [confirm]);
  const key = upload.clientId ?? '';
  const line = takeUploadLine(upload, Boolean(key && local.has(key)), Boolean(key && running.has(key)));
  const changed = () => { refreshShows(); onChanged?.(); };

  const resume = async () => {
    if (!me || !key) return;
    const r = await resumeTake(me, key, changed);
    if (r === 'busy') showToast('info', 'It is already uploading in another Cue tab.');
    if (r === 'none') showToast('error', 'This browser no longer holds that recording.');
  };
  const act = async (fn: () => Promise<{ success?: boolean; message?: string }>, fail: string) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r.success) changed(); else showToast('error', r.message || fail);
    } catch { showToast('error', fail); }
    setBusy(false);
    setConfirm(false);
  };
  const keep = () => act(() => api.post(`/api/recordings/${takeId}/keep-arrived`, {}) as Promise<{ success?: boolean; message?: string }>, 'Could not keep what arrived.');
  const remove = () => act(() => api.delete(`/api/recordings/${takeId}`) as Promise<{ success?: boolean; message?: string }>, 'Could not remove that take.');

  const icon = line.spinner ? <Loader2 size={15} className="animate-spin" aria-hidden />
    : line.tone === 'failed' ? <AlertTriangle size={15} aria-hidden /> : <PauseCircle size={15} aria-hidden />;
  if (confirm) {
    return (
      <span className="flex flex-wrap items-center gap-2" role="group" aria-label="Remove take">
        <span className="font-medium">Remove this take? It moves to the Trash.</span>
        <button type="button" disabled={busy} onClick={() => void remove()} className={BTN_DANGER_SM}>Remove</button>
        <button type="button" ref={keepRef} onClick={() => setConfirm(false)} className={BTN_SECONDARY}>Keep</button>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-2" data-upload-state={upload.state}>
      <span className={`flex items-center gap-1.5 ${line.tone === 'failed' ? 'font-medium text-black' : 'text-[#4A4E55]'}`}>{icon} {line.text}</span>
      {line.resume && <button type="button" onClick={() => void resume()} className={BTN_PRIMARY_SM}>Resume upload</button>}
      {line.keep && <button type="button" disabled={busy} onClick={() => void keep()} className={BTN_SECONDARY}>Keep what arrived</button>}
      {line.remove && <button type="button" onClick={() => setConfirm(true)} className={BTN_SECONDARY}>Remove take</button>}
    </span>
  );
}
