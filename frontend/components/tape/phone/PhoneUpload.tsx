'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Loader2, Smartphone, Upload } from 'lucide-react';
import { apiOrigin } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { looksLikeMedia, MEDIA_ACCEPT } from '@/lib/upload/addFiles';
import { setUploadLink } from '@/lib/upload/multipartApi';
import { uploadQueue } from '@/lib/upload/uploadQueue';
import { PENDING } from '@/lib/upload/scheduler';
import { UploadRow } from '../uploadTray/UploadRow';
import { tapeFontVars } from '../fonts';
import { BTN_PRIMARY, LIST_CARD } from '../ui';
import { useWakeLock } from './useWakeLock';

/**
 * The page a phone opens from the QR code in Add recordings (/u/<token>), no
 * sign-in. Pattern from Google Photos' and Frame.io's mobile upload and the
 * "scan to send from your phone" hand-off of WhatsApp Web and Dropbox: one big
 * button that opens the camera roll, a bar per file, Retry when the network
 * drops. Files go through the same resumable route as the Library
 * (lib/upload/uploadQueue, parts of 5 MB that resume), limited by the link to
 * its one show; they appear on the computer as they arrive. The screen is kept
 * awake while files go up, where the browser allows (Screen Wake Lock).
 */

type Info = { projectId: string; showName: string; maxGb: number };
type Load = { kind: 'loading' } | { kind: 'closed'; line: string } | { kind: 'ready'; info: Info };

const CLOSED = 'This upload link has expired or was turned off. Scan the new code on your computer.';

async function readLink(token: string): Promise<Load> {
  try {
    const r = await fetch(`${apiOrigin()}/api/phone-uploads/phone/me`, { headers: { 'X-Upload-Token': token }, credentials: 'omit' });
    const body = (await r.json().catch(() => ({}))) as Partial<Info> & { message?: string };
    if (!r.ok || !body.projectId) return { kind: 'closed', line: r.status === 429 ? (body.message ?? 'Too many tries. Wait a few minutes.') : CLOSED };
    return { kind: 'ready', info: { projectId: body.projectId, showName: body.showName ?? 'your show', maxGb: body.maxGb ?? 10 } };
  } catch (e) {
    logger.warn('Phone upload link check failed', e);
    return { kind: 'closed', line: 'Cue could not be reached. Check your connection and open the link again.' };
  }
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className={`${tapeFontVars} min-h-[100dvh] bg-white font-tape text-black antialiased`}>
      <div className="mx-auto max-w-[480px] px-4 pb-16 pt-8">{children}</div>
    </main>
  );
}

export function PhoneUpload({ token }: { token: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [note, setNote] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const queue = useSyncExternalStore(uploadQueue.subscribe, uploadQueue.get, uploadQueue.get);
  const sending = queue.jobs.some((j) => PENDING.has(j.state));
  const awake = useWakeLock(sending);

  useEffect(() => {
    setUploadLink(token);
    void readLink(token).then(setLoad);
    return () => setUploadLink(null);
  }, [token]);

  if (load.kind === 'loading') return <Shell><p className="flex items-center gap-2 text-[15px] text-[#4A4E55]"><Loader2 size={16} className="animate-spin" /> Opening the upload link</p></Shell>;
  if (load.kind === 'closed') {
    return (
      <Shell>
        <div className="pt-16 text-center" data-testid="phone-link-closed">
          <p className="font-tape-display text-[26px] font-medium">Link closed</p>
          <p className="mt-2 text-[15px] text-[#4A4E55]">{load.line}</p>
        </div>
      </Shell>
    );
  }

  const { info } = load;
  const add = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    const media = files.filter((f) => looksLikeMedia(f) && f.size <= info.maxGb * 1024 ** 3);
    setNote(media.length < files.length ? `Only video and audio up to ${info.maxGb} GB each can be added.` : '');
    for (const f of media) void uploadQueue.add(f, info.projectId, { projectName: info.showName }).catch(() => undefined);
  };
  const done = queue.jobs.filter((j) => j.state === 'done').length;

  return (
    <Shell>
      <p className="flex items-center gap-2 text-[13px] font-medium text-[#4A4E55]"><Smartphone size={15} aria-hidden /> Sending to Cue</p>
      <h1 className="mt-1 font-tape-display text-[30px] font-medium leading-tight">Add to {info.showName}</h1>
      <p className="mt-2 text-[15px] text-[#4A4E55]">Pick videos or audio from your phone. They show up on your computer as they arrive.</p>
      <button type="button" onClick={() => input.current?.click()} className={`mt-6 w-full py-4 text-[17px] ${BTN_PRIMARY}`}>
        <Upload size={18} aria-hidden /> Choose videos or audio
      </button>
      <input ref={input} type="file" accept={MEDIA_ACCEPT} multiple hidden aria-label="Choose videos or audio" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      {note && <p role="alert" className="mt-3 text-[14px] text-[#C42A14]">{note}</p>}
      {queue.jobs.length > 0 && (
        <>
          <ul className={`mt-6 ${LIST_CARD}`} aria-label="Files">
            {queue.jobs.map((j) => (
              <UploadRow key={j.id} job={j} onPause={() => uploadQueue.pause(j.id)} onResume={() => uploadQueue.resume(j.id)} onCancel={() => void uploadQueue.cancel(j.id)} />
            ))}
          </ul>
          <p className="mt-3 text-[13px] text-[#6B6F76]" aria-live="polite">
            {sending
              ? `Keep this page open${awake ? '; the screen stays on until the files are in' : ' and the screen on until the files are in'}. If the connection drops, they carry on from where they stopped.`
              : `${done} of ${queue.jobs.length} added. You can pick more, or close this page.`}
          </p>
        </>
      )}
    </Shell>
  );
}
