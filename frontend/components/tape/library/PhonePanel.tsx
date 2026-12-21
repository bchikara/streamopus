'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, Smartphone } from 'lucide-react';
import { api } from '@/lib/api';
import { sizeText } from '@/lib/upload/addFiles';
import { QrCode } from './QrCode';
import { BTN_SECONDARY, FOCUS } from '../ui';
import { HowToConnect } from '../help/HowToConnect';

/**
 * Add recordings > From your phone. A QR code and a short link (the
 * WhatsApp Web / Dropbox "scan to send from your phone" hand-off) that opens
 * a no-sign-in page on the phone for 30 minutes, for this one show; the link
 * can be turned off here at any time. Files appear below as the phone sends
 * them (polled, backend GET /api/phone-uploads/:id) and land in the show like
 * any other upload.
 */

interface Link { id: string; url: string; expiresAt: string }
interface PhoneFile { id: string; name: string; size: number; loaded: number; state: 'uploading' | 'done' | 'failed' | 'cancelled'; error?: string }

const POLL_MS = 2000;

function minutesLeft(expiresAt: string, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60_000));
}

function FileRows({ files }: { files: PhoneFile[] }) {
  if (!files.length) return <p className="text-[13px] text-[#6B6F76]">Nothing sent yet. Files appear here as they arrive.</p>;
  return (
    <ul className="tape-list divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black" aria-label="Files from your phone" data-testid="phone-files">
      {files.map((f) => (
        <li key={f.id} className="px-4 py-3" data-state={f.state}>
          <div className="flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{f.name}</span>
            <span className="shrink-0 text-[13px] tabular-nums text-[#6B6F76]">{f.state === 'uploading' ? `${sizeText(f.loaded)} of ${sizeText(f.size)}` : sizeText(f.size)}</span>
            {f.state === 'done' && <Check size={16} aria-label="Added" />}
            {f.state === 'uploading' && <Loader2 size={16} className="animate-spin" aria-label="Uploading" />}
          </div>
          {f.state === 'uploading' && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#E3E5E8]" role="progressbar" aria-valuenow={Math.round((f.loaded / Math.max(1, f.size)) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${f.name} upload`}>
              <div className="h-full rounded-full bg-black transition-[width]" style={{ width: `${(f.loaded / Math.max(1, f.size)) * 100}%` }} />
            </div>
          )}
          {f.state === 'failed' && <p role="alert" className="mt-1 text-[13px] text-[#C42A14]">{f.error ?? 'This file did not upload.'}</p>}
          {f.state === 'cancelled' && <p className="mt-1 text-[13px] text-[#6B6F76]">Cancelled on the phone.</p>}
        </li>
      ))}
    </ul>
  );
}

function usePhoneLink(projectId: string | null, onFileIn: () => void) {
  const [link, setLink] = useState<Link | null>(null);
  const [state, setState] = useState<'open' | 'expired' | 'revoked'>('open');
  const [files, setFiles] = useState<PhoneFile[]>([]);
  const [error, setError] = useState('');
  const seen = useRef(new Set<string>());
  const told = useRef(onFileIn);
  useEffect(() => { told.current = onFileIn; });

  const make = useCallback(async (show: string) => {
    setError('');
    const r = (await api.post('/api/phone-uploads', { projectId: show })) as Partial<Link> & { message?: string };
    if (!r.id || !r.url || !r.expiresAt) { setError(r.message || 'Could not make a link. Try again.'); return; }
    setLink({ id: r.id, url: r.url, expiresAt: r.expiresAt });
    setState('open');
  }, []);

  useEffect(() => { if (projectId) void make(projectId); }, [projectId, make]);

  useEffect(() => {
    if (!link) return;
    let alive = true;
    const tick = async () => {
      const r = (await api.get(`/api/phone-uploads/${link.id}`)) as { state?: 'open' | 'expired' | 'revoked'; files?: PhoneFile[] };
      if (!alive || !r.files) return;
      setFiles(r.files);
      if (r.state) setState(r.state);
      const fresh = r.files.filter((f) => f.state === 'done' && !seen.current.has(f.id));
      fresh.forEach((f) => seen.current.add(f.id));
      if (fresh.length) told.current();
    };
    void tick();
    const id = window.setInterval(() => void tick(), POLL_MS);
    return () => { alive = false; window.clearInterval(id); };
  }, [link]);

  const turnOff = async () => {
    if (!link) return;
    await api.delete(`/api/phone-uploads/${link.id}`);
    setState('revoked');
  };
  return { link, state, files, error, make, turnOff };
}

export function PhonePanel({ projectId, ensureShow, onFileIn }: { projectId: string | null; ensureShow: () => Promise<string | null>; onFileIn: () => void }) {
  const { link, state, files, error, make, turnOff } = usePhoneLink(projectId, onFileIn);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 15_000); return () => window.clearInterval(id); }, []);
  const left = link ? minutesLeft(link.expiresAt, now) : 0;
  const open = Boolean(link) && state === 'open' && left > 0;

  if (!projectId) {
    return (
      <div className="rounded-[20px] bg-[#F6F7F8] p-5 text-center">
        <p className="text-[15px]">Name the new show first, then scan a code with your phone.</p>
        <button type="button" onClick={() => void ensureShow()} className={`mt-3 ${BTN_SECONDARY}`}><Smartphone size={15} aria-hidden /> Make the show and a code</button>
        {error && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">{error}</p>}
      </div>
    );
  }

  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link.url); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  const short = link ? link.url.replace(/^https?:\/\//, '') : '';
  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center gap-4 rounded-[20px] bg-[#F6F7F8] p-5 sm:flex-row sm:items-start">
        <div className="shrink-0 rounded-[16px] border-[1.5px] border-black bg-white p-2">
          {open && link ? <QrCode text={link.url} label="QR code to send files from your phone" /> : <div className="grid h-[184px] w-[184px] place-items-center text-center text-[14px] text-[#4A4E55]">{link ? (state === 'revoked' ? 'Link turned off' : 'Link expired') : <Loader2 size={18} className="animate-spin" aria-label="Making a code" />}</div>}
        </div>
        <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
          <p className="text-[15px] font-semibold">Scan with your phone&apos;s camera</p>
          <p className="text-[14px] text-[#4A4E55]">Pick videos or audio from your camera roll. No sign-in on the phone; the link adds files to this show only.</p>
          <HowToConnect guide="import-phone" label="Help sending from a phone" />
          {open && link && (
            <>
              <p className="break-all font-mono text-[13px]" data-testid="phone-link">{short}</p>
              <p className="text-[13px] text-[#6B6F76]">Works for {left} more minute{left === 1 ? '' : 's'}.</p>
              <div className="flex flex-wrap justify-center gap-2 sm:justify-start">
                <button type="button" onClick={() => void copy()} className={BTN_SECONDARY}>{copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} {copied ? 'Copied' : 'Copy link'}</button>
                <button type="button" onClick={() => void turnOff()} className={`rounded-full px-3 py-2 text-[14px] font-medium underline-offset-2 hover:underline ${FOCUS}`}>Turn off link</button>
              </div>
            </>
          )}
          {!open && link && <button type="button" onClick={() => void make(projectId)} className={BTN_SECONDARY}>New code</button>}
          {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
        </div>
      </div>
      <FileRows files={files} />
    </div>
  );
}
