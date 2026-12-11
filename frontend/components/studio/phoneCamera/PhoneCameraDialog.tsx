'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, Smartphone } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { QrCode } from '@/components/tape/library/QrCode';
import { BTN_SECONDARY, FOCUS, LIST_CARD } from '@/components/tape/ui';
import { phoneLabel } from '@/lib/phoneCamera/identity';
import { usePhoneCameras } from '@/lib/phoneCamera/usePhoneCameras';
import { useParticipants } from '@/contexts/studioStores';
import { useMyPhoneCamera } from './useMyPhoneCamera';

/**
 * "Use your phone as a camera". Riverside, StreamYard and Ecamm all hand the
 * phone over with a QR code beside a short link, then turn the same card into
 * a "connected" state with the phone's live picture (Ecamm's camera list,
 * Camo's device card). StreamYard's rule for when it airs: the phone arrives
 * backstage and the crew puts it on stage, so a phone never goes live by
 * itself. The card changes in place (code, connected, used up); nothing here
 * blocks the call underneath.
 */

function Toggle({ on, label, onChange, testId }: { on: boolean; label: string; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} data-testid={testId}
      className={`relative h-6 w-10 shrink-0 rounded-full border-[1.5px] border-black ${on ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`}>
      <span className={`absolute top-[3px] h-3.5 w-3.5 rounded-full bg-black transition-[left] ${on ? 'left-[19px]' : 'left-[3px]'}`} />
    </button>
  );
}

function Preview({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (ref.current) ref.current.srcObject = stream; }, [stream]);
  return (
    <div className="grid aspect-video w-full place-items-center overflow-hidden rounded-[16px] border-[1.5px] border-black bg-[#111]">
      {stream ? <video ref={ref} autoPlay muted playsInline className="h-full w-full object-contain" data-testid="my-phone-preview" />
        : <p className="flex items-center gap-2 text-[13px] text-white/80"><Loader2 size={14} className="animate-spin" aria-hidden /> Waiting for the picture</p>}
    </div>
  );
}

function Code({ url, expiresAt }: { url: string; expiresAt: string }) {
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 15_000); return () => window.clearInterval(id); }, []);
  const left = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60_000));
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); } };
  return (
    <div className="flex flex-col items-center gap-4 rounded-[20px] bg-[#F6F7F8] p-5 sm:flex-row sm:items-start">
      <div className="shrink-0 rounded-[16px] border-[1.5px] border-black bg-white p-2"><QrCode text={url} size={168} label="QR code to use your phone as a camera" /></div>
      <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
        <p className="text-[15px] font-semibold">Scan with your phone&apos;s camera</p>
        <p className="text-[14px] text-[#4A4E55]">It opens in the browser, no app and no sign-in, and joins as your second camera. The code works once.</p>
        <p className="break-all font-mono text-[13px]" data-testid="phone-camera-link">{url.replace(/^https?:\/\//, '')}</p>
        <p className="text-[13px] text-[#6B6F76]">Works for {left} more minute{left === 1 ? '' : 's'}.</p>
        <button type="button" onClick={() => void copy()} className={BTN_SECONDARY}>{copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} {copied ? 'Copied' : 'Copy link'}</button>
      </div>
    </div>
  );
}

export interface PhoneCameraDialogProps { open: boolean; onClose: () => void; sessionId: string; me: string; crew: boolean; onStage: (userId: string, on: boolean) => void }

export function PhoneCameraDialog({ open, onClose, sessionId, me, crew, onStage }: PhoneCameraDialogProps) {
  const p = useMyPhoneCamera(sessionId, open, crew);
  const cams = usePhoneCameras();
  const people = useParticipants();
  const state = p.mine?.state;
  const close = () => { p.reset(); onClose(); };
  const others = p.phones.filter((x) => x.userId !== me);
  return (
    <Modal open={open} onClose={close} title="Use your phone as a camera" description="A second angle from the phone in your pocket. It records its own copy and shows up as another camera in the editor." maxWidth="max-w-xl">
      <div className="space-y-4" data-testid="phone-camera-dialog" data-state={state ?? 'making'}>
        {state === 'connected' ? (
          <div className="space-y-3">
            <Preview stream={cams.get(me)?.stream ?? null} />
            <div className="flex items-center gap-3">
              <Smartphone size={18} aria-hidden />
              <p className="flex-1 text-[15px] font-semibold" role="status">Your phone is connected</p>
              {crew ? <><span className="text-[14px]">On stage</span><Toggle on={p.mine?.onStage ?? false} label="Put your phone camera on stage" onChange={(v) => onStage(me, v)} testId="my-phone-on-stage" /></>
                : <span className="text-[13px] text-[#4A4E55]">The host puts it on stage</span>}
            </div>
            <button type="button" onClick={() => void p.turnOff()} className={BTN_SECONDARY}>Disconnect phone</button>
          </div>
        ) : p.link && state === 'waiting' ? <Code url={p.link.url} expiresAt={p.link.expiresAt} />
          : p.making || !state ? <p className="flex items-center gap-2 text-[14px] text-[#4A4E55]"><Loader2 size={15} className="animate-spin" aria-hidden /> Making a code</p>
            : (
              <div className="rounded-[20px] bg-[#F6F7F8] p-5 text-center">
                <p className="text-[15px]">{state === 'revoked' ? 'That phone is disconnected.' : 'That code ran out.'}</p>
                <button type="button" onClick={() => void p.make()} className={`mt-3 ${BTN_SECONDARY}`}>New code</button>
              </div>
            )}
        {p.error && <p role="alert" className="text-[13px] text-[#C42A14]">{p.error}</p>}
        {crew && others.length > 0 && (
          <section aria-label="Phone cameras in this show" className="space-y-2">
            <p className="text-[13px] font-semibold">Phone cameras in this show</p>
            <ul className={LIST_CARD}>
              {others.map((x) => {
                const name = phoneLabel(cams.get(x.userId)?.name || people.get(x.userId)?.userName);
                return (
                  <li key={x.userId} className="flex items-center gap-3 px-4 py-3">
                    <Smartphone size={16} aria-hidden />
                    <span className="flex-1 truncate text-[14px]">{name}</span>
                    <span className="text-[13px] text-[#4A4E55]">On stage</span>
                    <Toggle on={x.onStage} label={`Put ${name} on stage`} onChange={(v) => onStage(x.userId, v)} testId={`phone-on-stage-${x.userId}`} />
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}
