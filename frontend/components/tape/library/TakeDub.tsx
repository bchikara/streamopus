'use client';

import { useEffect, useState } from 'react';
import { AudioLines, Check, Download, Loader2, Plus } from 'lucide-react';
import { addFileToShow } from '@/lib/upload/addFiles';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT } from '../ui';
import { languageName } from './transcriptText';
import { MAX_SPEECH_CHARS, speak, useVoices } from './voicesData';
import { NotSetUp } from '../states/NotSetUp';

/**
 * AI voice for a translation: the translated text read out in a chosen voice
 * (the old show page's "AI voice" / dubbing, moved here under the
 * translation it reads). Patterns borrowed: ElevenLabs Dubbing and Descript's
 * Translate (pick a voice, listen before keeping it, then download or keep it
 * with the project). Kept by adding it to the show as its own recording,
 * through the same upload as any file. When the speech service is not set up
 * on the server, one calm grey line says so, as Titles & description does
 * without an AI key.
 */

type Kept = 'no' | 'adding' | 'yes' | 'failed';

export function TakeDub({ takeName, language, text, showId }: { takeName: string; language: string; text: string; showId: string }) {
  const { voices, available, error: listError } = useVoices();
  const [voice, setVoice] = useState('');
  const [state, setState] = useState<{ busy: boolean; error?: string; off?: boolean }>({ busy: false });
  const [made, setMade] = useState<{ file: File; url: string } | null>(null);
  const [kept, setKept] = useState<Kept>('no');
  const chosen = voice || voices?.[0]?.id || '';
  const lang = languageName(language);
  const tooLong = text.length > MAX_SPEECH_CHARS;

  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url); }, [made]);

  const make = async () => {
    setState({ busy: true }); setKept('no');
    const r = await speak(text, chosen, `${takeName} (${lang} voice)`);
    if ('unavailable' in r) setState({ busy: false, off: true });
    else if ('error' in r) setState({ busy: false, error: r.error });
    else { setMade(r); setState({ busy: false }); }
  };
  const keep = async () => {
    if (!made) return;
    setKept('adding');
    try { await addFileToShow(made.file, showId); setKept('yes'); } catch { setKept('failed'); }
  };

  const off = !available || state.off;
  return (
    <section aria-label="AI voice" data-testid="take-dub" className="mt-4 rounded-[20px] bg-[#F6F7F8] p-4">
      <h3 className="flex items-center gap-1.5 text-[14px] font-semibold"><AudioLines size={14} aria-hidden /> AI voice in {lang}</h3>
      {off && <NotSetUp testId="dub-unavailable" className="mt-2 text-[14px] text-[#4A4E55]" what="AI voices" plural fallback="The translation stays as text." />}
      {!off && tooLong && <p className="mt-2 text-[14px] text-[#4A4E55]">This translation is longer than {MAX_SPEECH_CHARS.toLocaleString()} characters, more than one voice can read at a time. Copy a part into a voiceover instead.</p>}
      {!off && !tooLong && (
        <>
          <p className="mt-1 text-[14px] text-[#4A4E55]">The translation above, read out in a voice you pick. Listen first, then keep it.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select aria-label="Voice" value={chosen} onChange={(e) => { setVoice(e.target.value); setMade(null); }} disabled={!voices?.length || state.busy} className={`${INPUT} !w-auto !py-1.5 !text-[14px]`}>
              {!voices && <option>Loading voices…</option>}
              {voices?.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.description}</option>)}
            </select>
            <button type="button" onClick={() => void make()} disabled={state.busy || !chosen} className={BTN_PRIMARY_SM}>
              {state.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} {state.busy ? 'Making it…' : made ? 'Make it again' : `Make the ${lang} voice`}
            </button>
          </div>
        </>
      )}
      {!off && made && (
        <div className="mt-3 space-y-2">
          <audio src={made.url} controls className="w-full" aria-label={`Listen to the ${lang} voice`} />
          <div className="flex flex-wrap items-center gap-2">
            <a href={made.url} download={made.file.name} className={BTN_SECONDARY}><Download size={14} aria-hidden /> Download</a>
            {kept === 'yes'
              ? <span role="status" className="inline-flex items-center gap-1.5 text-[14px]"><Check size={14} aria-hidden /> Added to the show as its own recording</span>
              : <button type="button" onClick={() => void keep()} disabled={kept === 'adding'} className={`${BTN_SECONDARY} ${FOCUS}`}>{kept === 'adding' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Plus size={14} aria-hidden />} Add to this show</button>}
          </div>
          {kept === 'failed' && <p role="alert" className="text-[13px] text-[#C42A14]">It could not be added to the show. Try again, or download it.</p>}
        </div>
      )}
      {!off && (state.error || listError) && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">{state.error || listError}</p>}
    </section>
  );
}
