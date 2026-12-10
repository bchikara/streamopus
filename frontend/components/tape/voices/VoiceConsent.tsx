'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Mic, Square } from 'lucide-react';
import { apiOrigin } from '@/lib/api-config';
import { loadConsentAsk, type ConsentAsk } from '@/lib/aiTrust/api';
import { asLoadError } from '@/lib/net/loadError';
import { logger } from '@/lib/logger';
import { tapeFontVars } from '../fonts';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT } from '../ui';

/**
 * The voice consent link (/voice-consent/<token>), sent only to the voice's
 * owner and opened signed in as them (the server refuses anyone else, the
 * person who asked included). ElevenLabs'
 * voice verification and Descript's Overdub consent: the person whose voice
 * it is reads one sentence out loud, and that recording is kept with the
 * voice as the proof. They hear it back before sending; nothing is sent
 * until they press Send. Saying no is simply closing the page.
 */

type Phase = { kind: 'loading' } | { kind: 'signin' } | { kind: 'closed'; line: string } | { kind: 'ready'; ask: ConsentAsk } | { kind: 'done' };

function useRecorder() {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const rec = useRef<MediaRecorder | null>(null);
  const start = async () => {
    setError(''); setBlob(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const parts: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      r.onstop = () => { stream.getTracks().forEach((t) => t.stop()); setBlob(new Blob(parts, { type: r.mimeType || 'audio/webm' })); };
      r.start(1000);
      rec.current = r;
      setRecording(true);
    } catch (e) {
      logger.warn('Consent recording could not start', e);
      setError('Cue could not use your microphone. Allow it in the browser and try again.');
    }
  };
  const stop = () => { rec.current?.stop(); setRecording(false); };
  return { blob, recording, error, start, stop };
}

export function VoiceConsent({ token }: { token: string }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const r = useRecorder();
  const url = useMemo(() => (r.blob ? URL.createObjectURL(r.blob) : ''), [r.blob]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => {
    loadConsentAsk(token).then((ask) => { setPhase({ kind: 'ready', ask }); setName(ask.subjectName); })
      .catch((e: unknown) => {
        const err = asLoadError(e);
        setPhase(err.kind === 'signed-out' ? { kind: 'signin' } : { kind: 'closed', line: err.message || 'This consent link is not valid any more.' });
      });
  }, [token]);
  const send = async () => {
    if (!r.blob) return;
    setBusy(true); setError('');
    try {
      const res = await fetch(`${apiOrigin()}/api/voice-consent/${encodeURIComponent(token)}?name=${encodeURIComponent(name.trim())}`, {
        method: 'POST', body: r.blob, credentials: 'include',
        headers: { 'Content-Type': r.blob.type || 'audio/webm', ...(localStorage.getItem('token') ? { Authorization: `Bearer ${localStorage.getItem('token')}` } : {}) },
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) { setError(body.message ?? 'It was not sent. Try again.'); return; }
      setPhase({ kind: 'done' });
    } catch { setError('Cue could not be reached. Check your connection and try again.'); } finally { setBusy(false); }
  };
  return (
    <main className={`${tapeFontVars} mx-auto min-h-screen max-w-[640px] bg-white px-5 py-12 font-tape text-black antialiased`}>
      <h1 className="font-tape-display text-[36px] font-medium leading-tight">Your voice, your say</h1>
      {phase.kind === 'loading' && <p className="mt-6 text-[15px] text-[#4A4E55]"><Loader2 size={16} className="mr-2 inline animate-spin" aria-hidden />Opening the link</p>}
      {phase.kind === 'signin' && (
        <div className="mt-6 space-y-4" data-testid="consent-signin">
          <p className="text-[16px]">Someone asked to make an AI copy of your voice. Only you can agree, so sign in to your Cue account first.</p>
          <a href={`/signin?redirect=${encodeURIComponent(`/voice-consent/${token}`)}`} className={BTN_PRIMARY}>Sign in</a>
        </div>
      )}
      {phase.kind === 'closed' && <p role="alert" className="mt-6 text-[15px]" data-testid="consent-closed">{phase.line}</p>}
      {phase.kind === 'done' && <p className="mt-6 flex items-center gap-2 text-[16px] font-medium" data-testid="consent-done"><Check size={18} aria-hidden />Thank you. Your consent is recorded. You can ask them to delete the voice at any time.</p>}
      {phase.kind === 'ready' && (
        <div className="mt-6 space-y-5">
          <p className="text-[16px]">{phase.ask.makerName} asked to make an AI copy of your voice with Cue. Nothing is made unless you say the sentence below out loud and send it.</p>
          <blockquote className="rounded-[20px] border-[1.5px] border-black bg-[#F6F7F8] p-5 text-[17px] leading-relaxed" data-testid="consent-phrase">{phase.ask.phrase}</blockquote>
          <label className="block space-y-1.5"><span className="text-[14px] font-medium">Your full name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={INPUT} />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            {r.recording
              ? <button type="button" onClick={r.stop} className={BTN_SECONDARY}><Square size={14} aria-hidden />Stop</button>
              : <button type="button" onClick={() => void r.start()} className={BTN_SECONDARY}><Mic size={14} aria-hidden />{r.blob ? 'Record again' : 'Record the sentence'}</button>}
            {r.recording && <span className="text-[14px] font-medium text-[#C42A14]" role="status">Recording</span>}
          </div>
          {url && <audio controls src={url} className="w-full" aria-label="Your recording" />}
          {(r.error || error) && <p role="alert" className="text-[14px] font-medium text-[#C42A14]">{r.error || error}</p>}
          <button type="button" disabled={!r.blob || !name.trim() || busy} onClick={() => void send()} className={BTN_PRIMARY} data-testid="consent-send">
            {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}I agree, send my consent
          </button>
          <p className="text-[13px] text-[#6B6F76]">The link ends {new Date(phase.ask.endsAt).toLocaleDateString()}. If you do not agree, close this page; nothing is made.</p>
        </div>
      )}
    </main>
  );
}
