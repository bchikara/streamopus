'use client';

import { useState } from 'react';
import { Check, Copy, Loader2, Mic, Trash2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { createVoice, deleteVoice, loadVoices, type VoiceView } from '@/lib/aiTrust/api';
import { asLoadError } from '@/lib/net/loadError';
import { useLibrary, useSessionDetail } from '../library/data';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_PRIMARY, BTN_SECONDARY, CHIP, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';

/**
 * Settings > Voice clones (ux-ai-trust). ElevenLabs' voice verification and
 * Descript's Overdub: a voice is only copied with recorded consent from the
 * person it belongs to. One's own voice: the statement, a ticked box and a
 * typed name. Anyone else's: a link they open to say the consent sentence out
 * loud; until they do, the voice shows "Waiting for consent" and nothing is
 * made from it. The server decides whose a track is, so a guest's track can
 * never be made "mine".
 */

const SELECT = `${INPUT} !py-2 !text-[14px]`;

type TrackPick = { rec: string; track: string };

/** The people in one recording (rendered only once a recording is picked, so nothing is fetched before). */
function TrackOptions({ sessionKey, value, onChange }: { sessionKey: string; value: TrackPick; onChange: (v: TrackPick) => void }) {
  const detail = useSessionDetail(sessionKey);
  const tracks = (detail.item?.takes ?? []).flatMap((t) => t.tracks.filter((k) => k.status === 'ready' && (k.type === 'audio' || k.type === 'video')).map((k) => ({ rec: t.id, track: k.id, label: `${t.name} · ${k.person || 'Someone'} (${k.type})` })));
  return (
    <select value={value.track} disabled={!tracks.length} onChange={(e) => { const t = tracks.find((x) => x.track === e.target.value); onChange(t ? { rec: t.rec, track: t.track } : { rec: '', track: '' }); }} className={SELECT} data-testid="voice-track">
      <option value="">{tracks.length ? 'Pick the person' : 'Loading the people'}</option>
      {tracks.map((t) => <option key={t.track} value={t.track}>{t.label}</option>)}
    </select>
  );
}

function TrackPicker({ value, onChange }: { value: TrackPick; onChange: (v: TrackPick) => void }) {
  const lib = useLibrary();
  const [key, setKey] = useState('');
  const items = (lib.data?.items ?? []).filter((i) => i.takes.length > 0).slice(0, 50);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block space-y-1.5"><span className="text-[13px] font-medium">Recording</span>
        <select value={key} onChange={(e) => { setKey(e.target.value); onChange({ rec: '', track: '' }); }} className={SELECT} data-testid="voice-session">
          <option value="">Pick a recording</option>
          {items.map((i) => <option key={i.key} value={i.key}>{i.showName}: {i.name}</option>)}
        </select>
      </label>
      <label className="block space-y-1.5"><span className="text-[13px] font-medium">Whose voice</span>
        {key ? <TrackOptions key={key} sessionKey={key} value={value} onChange={onChange} /> : <select disabled className={SELECT}><option>Pick a recording first</option></select>}
      </label>
    </div>
  );
}

function NewVoice({ statement, onMade }: { statement: string; onMade: () => void }) {
  const [src, setSrc] = useState<TrackPick>({ rec: '', track: '' });
  const [whose, setWhose] = useState<'mine' | 'someone'>('mine');
  const [name, setName] = useState('');
  const [agree, setAgree] = useState(false);
  const [signed, setSigned] = useState('');
  const [subject, setSubject] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const submit = async () => {
    setBusy(true); setError(''); setLink('');
    try {
      const r = await createVoice({ recordingId: src.rec, trackId: src.track, name: name || 'Voice', whose, ...(whose === 'mine' ? { consent: { agree, signedName: signed } } : { subjectName: subject }) });
      if (r.consentUrl) setLink(r.consentUrl);
      onMade();
    } catch (e) { setError(asLoadError(e).message || 'Could not make the voice.'); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4 rounded-[20px] border-[1.5px] border-black p-5" data-testid="voice-new">
      <TrackPicker value={src} onChange={setSrc} />
      <label className="block space-y-1.5"><span className="text-[13px] font-medium">Name the voice</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="My narration voice" className={SELECT} />
      </label>
      <div role="radiogroup" aria-label="Whose voice is it" className={`inline-flex ${SEGMENTED}`}>
        <button type="button" role="radio" aria-checked={whose === 'mine'} onClick={() => setWhose('mine')} className={SEGMENT}>My own voice</button>
        <button type="button" role="radio" aria-checked={whose === 'someone'} onClick={() => setWhose('someone')} className={SEGMENT}>Someone else</button>
      </div>
      {whose === 'mine' ? (
        <div className="space-y-3">
          <label className="flex items-start gap-2 text-[14px]">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1 h-4 w-4 accent-black" data-testid="voice-agree" />
            <span>{statement}</span>
          </label>
          <input value={signed} onChange={(e) => setSigned(e.target.value)} maxLength={80} placeholder="Type your full name to sign" aria-label="Your full name" className={SELECT} data-testid="voice-signed" />
        </div>
      ) : (
        <div className="space-y-2">
          <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={80} placeholder="Their full name" aria-label="Their full name" className={SELECT} data-testid="voice-subject" />
          <p className="text-[13px] text-[#4A4E55]">You get a link to send them. They say a consent sentence out loud; nothing is made from their voice until they do.</p>
        </div>
      )}
      {error && <p role="alert" className="text-[14px] font-medium text-[#C42A14]" data-testid="voice-error">{error}</p>}
      {link && <ConsentLink url={link} />}
      <button type="button" disabled={busy || !src.track} onClick={() => void submit()} className={BTN_PRIMARY} data-testid="voice-make">
        {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}{whose === 'mine' ? 'Save my voice' : 'Get a consent link'}
      </button>
    </div>
  );
}

function ConsentLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2 rounded-[16px] bg-[#F6F7F8] p-4" data-testid="voice-consent-link">
      <p className="text-[14px]">Send this link only to the person whose voice it is. It works once, for 7 days.</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all text-[13px]">{url}</code>
        <button type="button" onClick={() => { void navigator.clipboard.writeText(url).then(() => setCopied(true)); }} className={BTN_SECONDARY}>{copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}{copied ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  );
}

function VoiceRow({ v, onGone }: { v: VoiceView; onGone: () => void }) {
  const [busy, setBusy] = useState(false);
  const consent = v.consent
    ? `${v.consent.method === 'spoken' ? 'Spoken consent recorded' : 'Own voice, checkbox signed'} by ${v.consent.signedName}, ${new Date(v.consent.at).toLocaleDateString()}`
    : `Waiting for ${v.subjectName ?? 'them'} to say the consent sentence${v.consentEndsAt ? ` (link ends ${new Date(v.consentEndsAt).toLocaleDateString()})` : ''}`;
  return (
    <li className="flex flex-wrap items-center gap-4 px-5 py-4" data-testid="voice-row" data-status={v.status}>
      <Mic size={18} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-medium">{v.name}{v.subjectName ? ` · ${v.subjectName}` : ''}</p>
        <p className="text-[13px] text-[#4A4E55]">{consent}</p>
      </div>
      <span className={CHIP}>{v.status === 'consented' ? 'Consent on file' : 'Waiting for consent'}</span>
      <button type="button" disabled={busy} aria-label={`Delete ${v.name}`} onClick={() => { setBusy(true); void deleteVoice(v.id).then(onGone).finally(() => setBusy(false)); }} className={BTN_SECONDARY}><Trash2 size={14} aria-hidden />Delete</button>
    </li>
  );
}

export function VoiceClonesSection() {
  const q = useApiData('voice-clones', loadVoices);
  if (q.error && !q.data) return <LoadFailed error={q.error} what="your voices" onRetry={q.retry} />;
  if (!q.data) return null;
  return (
    <div className="space-y-6">
      {q.data.canCreate && <NewVoice statement={q.data.statement} onMade={q.retry} />}
      {q.data.voices.length > 0
        ? <ul className={LIST_CARD} aria-label="Voices">{q.data.voices.map((v) => <VoiceRow key={v.id} v={v} onGone={q.retry} />)}</ul>
        : <p className="text-[14px] text-[#4A4E55]">No voices yet.</p>}
      <p className="text-[13px] text-[#6B6F76]">Consent is kept with each voice and deleted with it. Making speech from a cloned voice is coming soon to Cue; voices with consent on file will be ready for it.</p>
    </div>
  );
}
