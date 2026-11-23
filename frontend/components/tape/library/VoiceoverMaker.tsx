'use client';

import { useEffect, useState } from 'react';
import { Loader2, Plus, Sparkles } from 'lucide-react';
import { api } from '@/lib/api';
import { apiOrigin } from '@/lib/api-config';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS, INPUT } from '../ui';

/**
 * A voiceover from typed text (ElevenLabs' and Descript's "type, pick a voice,
 * listen, use it"). The result is listened to first, then added to the list
 * of files and saved into the show like any other recording, through the same
 * upload. Moved from the old show page, where generating worked but saving to
 * the show failed (the result was posted as JSON to the file upload).
 */

interface Voice { id: string; name: string; gender: string; description: string }
const MAX = 20_000;

export function VoiceoverMaker({ onReady, disabled }: { onReady: (file: File) => void; disabled: boolean }) {
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [voice, setVoice] = useState('');
  const [text, setText] = useState('');
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const [made, setMade] = useState<{ file: File; url: string } | null>(null);

  useEffect(() => {
    void api.get('/api/voices').then((r) => {
      const list = (r as { voices?: Voice[] }).voices ?? [];
      // Say why the list is empty instead of leaving a blank, disabled picker.
      if (r.success === false) setState({ busy: false, error: 'Couldn’t load the voices. Try again in a minute.' });
      setVoices(list);
      setVoice((v) => v || list[0]?.id || '');
    });
  }, []);
  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url); }, [made]);

  const make = async () => {
    if (!text.trim()) { setState({ busy: false, error: 'Type what the voice should say.' }); return; }
    setState({ busy: true });
    const r = (await api.post('/api/voices/generate', { text, voiceId: voice })) as { success?: boolean; message?: string; audioUrl?: string };
    if (!r.success || !r.audioUrl) { setState({ busy: false, error: r.message || 'The voice could not be made. Try again in a minute.' }); return; }
    try {
      const res = await fetch(`${apiOrigin()}/${r.audioUrl.replace(/^\/+/, '')}`, { credentials: 'include' });
      if (!res.ok) throw new Error('download');
      const blob = await res.blob();
      const ext = (r.audioUrl.match(/\.(\w+)$/)?.[1] ?? 'wav').toLowerCase();
      const name = `Voiceover - ${text.trim().split(/\s+/).slice(0, 6).join(' ').replace(/[^\w\- ]+/g, '')}.${ext}`;
      const file = new File([blob], name, { type: ext === 'mp3' ? 'audio/mpeg' : 'audio/wav' });
      setMade({ file, url: URL.createObjectURL(file) });
      setState({ busy: false });
    } catch {
      setState({ busy: false, error: 'The voice was made but could not be fetched. Try again.' });
    }
  };

  return (
    <div className="space-y-3">
      <label className="block text-[15px] font-semibold">Voice
        <select value={voice} onChange={(e) => setVoice(e.target.value)} disabled={disabled || !voices?.length} className={`${INPUT} mt-1.5 font-normal`}>
          {!voices && <option>Loading voices…</option>}
          {voices?.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.description}</option>)}
        </select>
      </label>
      <label className="block text-[15px] font-semibold">What it says
        <textarea value={text} onChange={(e) => { setText(e.target.value.slice(0, MAX)); setMade(null); }} disabled={disabled} rows={5} placeholder="Welcome to the show. Today we talk about…" className={`${INPUT} mt-1.5 resize-y font-normal`} />
      </label>
      <p className="-mt-1 text-[12px] text-[#6B6F76]">{text.length.toLocaleString()} / {MAX.toLocaleString()} characters</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void make()} disabled={disabled || state.busy || !voice} className={made ? BTN_SECONDARY : BTN_PRIMARY}>
          {state.busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Sparkles size={16} aria-hidden />} {state.busy ? 'Making it…' : made ? 'Make it again' : 'Make the voiceover'}
        </button>
      </div>
      {state.error && <p role="alert" className="text-[14px] text-[#C42A14]">{state.error}</p>}
      {made && (
        <div className="space-y-2 rounded-[16px] bg-[#F6F7F8] p-3">
          <audio src={made.url} controls className="w-full" aria-label="Listen to the voiceover" />
          <button type="button" onClick={() => { onReady(made.file); setMade(null); setText(''); }} disabled={disabled} className={`${BTN_PRIMARY} ${FOCUS}`}><Plus size={16} aria-hidden /> Add to the files</button>
        </div>
      )}
    </div>
  );
}
