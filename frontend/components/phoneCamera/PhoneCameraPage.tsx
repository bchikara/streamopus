'use client';

import { useEffect, useRef, useState } from 'react';
import { Flashlight, FlashlightOff, Loader2, RefreshCcw } from 'lucide-react';
import { logger } from '@/lib/logger';
import { setCameraKey } from '@/lib/upload/multipartApi';
import { deviceKey, forgetKey } from '@/lib/phoneCamera/phoneApi';
import { phoneLabel } from '@/lib/phoneCamera/identity';
import { tapeFontVars } from '@/components/tape/fonts';
import { useWakeLock } from '@/components/tape/phone/useWakeLock';
import { FOCUS, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { usePhoneCapture } from './usePhoneCapture';
import { usePhoneRoom, type RoomStatus } from './usePhoneRoom';
import { usePhoneSync, usePhoneTake, useUploadsPending } from './usePhoneTake';

/**
 * The page a phone opens from "Add phone camera" in the studio (/c/<token>),
 * no sign-in. Camo's and Ecamm's phone side: the picture fills the screen,
 * the few controls sit at the bottom within thumb reach (front or back, flip,
 * torch), and one line at the top says what the phone is doing ("You're live
 * as Sam's second camera", Recording, Reconnecting). The screen is kept awake
 * while it is a camera (Wake Lock), and everything recovers by itself after
 * the screen was off or the tab was in the background.
 */

type Boot = { kind: 'opening' } | { kind: 'closed'; line: string } | { kind: 'ready'; key: string };

function Shell({ children }: { children: React.ReactNode }) {
  return <main className={`${tapeFontVars} min-h-[100dvh] bg-white font-tape text-black antialiased`}>{children}</main>;
}

function Closed({ line }: { line: string }) {
  return (
    <Shell>
      <div className="mx-auto max-w-[420px] px-4 pt-24 text-center" data-testid="phone-camera-closed">
        <p className="font-tape-display text-[26px] font-medium">Phone camera off</p>
        <p className="mt-2 text-[15px] text-[#4A4E55]">{line}</p>
      </div>
    </Shell>
  );
}

function statusLine(o: { room: RoomStatus; owner: string | null; recording: boolean; paused: boolean; offline: boolean }): { text: string; tone: 'live' | 'rec' | 'calm' } {
  if (o.room === 'elsewhere') return { text: 'This camera is open in another tab. Use that one.', tone: 'calm' };
  if (o.room === 'reconnecting' || o.offline) return { text: 'Reconnecting. Keep this page open.', tone: 'calm' };
  if (o.room !== 'live' || !o.owner) return { text: 'Connecting to the studio', tone: 'calm' };
  const who = `You’re live as ${phoneLabel(o.owner).replace(/ phone$/, '')} second camera`;
  if (o.recording) return { text: o.paused ? `${who} · Paused` : `${who} · Recording`, tone: o.paused ? 'calm' : 'rec' };
  return { text: who, tone: 'live' };
}

function Preview({ stream, mirror }: { stream: MediaStream | null; mirror: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (ref.current) ref.current.srcObject = stream; }, [stream]);
  return <video ref={ref} autoPlay muted playsInline className={`absolute inset-0 h-full w-full bg-[#111] object-cover ${mirror ? '-scale-x-100' : ''}`} aria-label="Your phone camera" />;
}

function Camera({ token, keyValue }: { token: string; keyValue: string }) {
  const sync = usePhoneSync(keyValue);
  const cap = usePhoneCapture(!sync.closed);
  const room = usePhoneRoom(sync.closed ? null : keyValue, cap.stream, sync.close);
  const take = usePhoneTake(sync.state, cap.stream, sync.closed);
  const pending = useUploadsPending();
  useWakeLock(!sync.closed || pending);
  useEffect(() => { if (sync.closed) forgetKey(token); }, [sync.closed, token]);

  if (sync.closed && !pending) return <Closed line="This phone is no longer a camera in the studio. To use it again, scan a new code there." />;
  const line = statusLine({ room, owner: sync.state?.ownerName ?? null, recording: take.recording, paused: take.paused, offline: sync.offline });
  const dot = line.tone === 'rec' ? 'bg-[#FF3B1F]' : line.tone === 'live' ? 'bg-[#C7F000]' : 'bg-[#C9CDD2]';
  return (
    <main className={`${tapeFontVars} fixed inset-0 overflow-hidden bg-[#111] font-tape text-black antialiased`} data-testid="phone-camera" data-room={room} data-recording={take.recording ? 'yes' : 'no'}>
      <Preview stream={cap.stream} mirror={cap.facing === 'user'} />
      <div className="absolute inset-x-0 top-0 flex justify-center p-3 pt-[max(env(safe-area-inset-top),12px)]">
        <p role="status" aria-live="polite" className="flex max-w-full items-center gap-2 rounded-full border-2 border-black bg-white px-4 py-2 text-[14px] font-semibold shadow-[0_3px_0_0_#000]" data-testid="phone-camera-status">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} aria-hidden />
          <span className="truncate">{line.text}</span>
        </p>
      </div>
      {cap.error && (
        <div role="alert" className="absolute inset-x-4 top-20 rounded-[16px] border-2 border-black bg-white p-4 text-[14px]">
          {cap.error} <button type="button" onClick={cap.retry} className={`ml-1 font-semibold underline ${FOCUS}`}>Try again</button>
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 p-4 pb-[max(env(safe-area-inset-bottom),16px)]">
        {sync.closed && pending && <p className="rounded-full bg-white px-4 py-2 text-[13px] font-medium">Disconnected. Finishing the upload, keep this page open.</p>}
        {!sync.closed && !take.recording && take.uploading && <p className="rounded-full bg-white px-4 py-2 text-[13px] font-medium">Uploading the last take</p>}
        <div className="flex items-center gap-3">
          <div role="radiogroup" aria-label="Which camera" className={SEGMENTED}>
            {([['user', 'Front'], ['environment', 'Back']] as const).map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={cap.facing === v} onClick={() => cap.setFacing(v)} className={`${SEGMENT} min-h-11 ${FOCUS}`}>{label}</button>
            ))}
          </div>
          <button type="button" onClick={cap.flip} aria-label="Flip camera" className={`grid h-12 w-12 place-items-center rounded-full border-2 border-black bg-white ${FOCUS}`}><RefreshCcw size={20} /></button>
          {cap.torch.supported && (
            <button type="button" onClick={() => void cap.setTorchOn(!cap.torch.on)} aria-pressed={cap.torch.on} aria-label="Torch"
              className={`grid h-12 w-12 place-items-center rounded-full border-2 border-black ${cap.torch.on ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`}>
              {cap.torch.on ? <Flashlight size={20} /> : <FlashlightOff size={20} />}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}

export function PhoneCameraPage({ token }: { token: string }) {
  const [boot, setBoot] = useState<Boot>({ kind: 'opening' });
  useEffect(() => {
    let alive = true;
    deviceKey(token)
      .then((r) => { if (!alive) return; if ('key' in r) { setCameraKey(r.key); setBoot({ kind: 'ready', key: r.key }); } else setBoot({ kind: 'closed', line: r.closed }); })
      .catch((e: unknown) => { logger.warn('Phone camera link check failed', e); if (alive) setBoot({ kind: 'closed', line: 'Cue could not be reached. Check your connection and open the link again.' }); });
    return () => { alive = false; setCameraKey(null); };
  }, [token]);
  if (boot.kind === 'opening') return <Shell><p className="flex items-center justify-center gap-2 pt-24 text-[15px] text-[#4A4E55]"><Loader2 size={16} className="animate-spin" /> Opening the camera link</p></Shell>;
  if (boot.kind === 'closed') return <Closed line={boot.line} />;
  return <Camera token={token} keyValue={boot.key} />;
}
