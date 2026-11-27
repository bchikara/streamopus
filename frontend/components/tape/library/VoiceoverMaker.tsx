'use client';

import { useEffect, useState } from 'react';
import { Loader2, Plus, Sparkles } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS, INPUT } from '../ui';
import { MAX_SPEECH_CHARS as MAX, speak, useVoices } from './voicesData';
import { NotSetUp } from '../states/NotSetUp';

/**
 * A voiceover from typed text (ElevenLabs' and Descript's "type, pick a voice,
 * listen, use it"). The result is listened to first, then added to the list
 * of files and saved into the show like any other recording, through the same
 * upload. When the speech service is not set up on the server, one calm line
 * says so (as Titles & description does without an AI key).
 */

export function VoiceoverMaker({ onReady, disabled }: { onReady: (file: File) => void; disabled: boolean }) {
  const { voices, available, error: listError } = useVoices();
  const [voice, setVoice] = useState('');
  const [text, setText] = useState('');
  const [state, setState] = useState<{ busy: boolean; error?: string; off?: boolean }>({ busy: false });
  const [made, setMade] = useState<{ file: File; url: string } | null>(null);
  const chosen = voice || voices?.[0]?.id || '';

  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url); }, [made]);

  if (!available || state.off) {
    return <NotSetUp testId="voiceover-unavailable" className="rounded-[16px] bg-[#F6F7F8] p-4 text-[14px] text-[#4A4E55]" what="AI voices" plural fallback="Record the voiceover yourself in the editor." />;
  }

  const make = async () => {
    if (!text.trim()) { setState({ busy: false, error: 'Type what the voice should say.' }); return; }
    setState({ busy: true });
    const r = await speak(text, chosen, `Voiceover - ${text.trim().split(/\s+/).slice(0, 6).join(' ')}`);
    if ('unavailable' in r) setState({ busy: false, off: true });
    else if ('error' in r) setState({ busy: false, error: r.error });
    else { setMade(r); setState({ busy: false }); }
  };

  return (
    <div className="space-y-3">
      <label className="block text-[15px] font-semibold">Voice
        <select value={chosen} onChange={(e) => setVoice(e.target.value)} disabled={disabled || !voices?.length} className={`${INPUT} mt-1.5 font-normal`}>
          {!voices && <option>Loading voices…</option>}
          {voices?.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.description}</option>)}
        </select>
      </label>
      <label className="block text-[15px] font-semibold">What it says
        <textarea value={text} onChange={(e) => { setText(e.target.value.slice(0, MAX)); setMade(null); }} disabled={disabled} rows={5} placeholder="Welcome to the show. Today we talk about…" className={`${INPUT} mt-1.5 resize-y font-normal`} />
      </label>
      <p className="-mt-1 text-[12px] text-[#6B6F76]">{text.length.toLocaleString()} / {MAX.toLocaleString()} characters</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void make()} disabled={disabled || state.busy || !chosen} className={made ? BTN_SECONDARY : BTN_PRIMARY}>
          {state.busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Sparkles size={16} aria-hidden />} {state.busy ? 'Making it…' : made ? 'Make it again' : 'Make the voiceover'}
        </button>
      </div>
      {(state.error || listError) && <p role="alert" className="text-[14px] text-[#C42A14]">{state.error || listError}</p>}
      {made && (
        <div className="space-y-2 rounded-[16px] bg-[#F6F7F8] p-3">
          <audio src={made.url} controls className="w-full" aria-label="Listen to the voiceover" />
          <button type="button" onClick={() => { onReady(made.file); setMade(null); setText(''); }} disabled={disabled} className={`${BTN_PRIMARY} ${FOCUS}`}><Plus size={16} aria-hidden /> Add to the files</button>
        </div>
      )}
    </div>
  );
}
