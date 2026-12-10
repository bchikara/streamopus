'use client';

import { useEffect, useState } from 'react';
import { AudioLines, Check, Download, Loader2, Plus } from 'lucide-react';
import { addFileToShow } from '@/lib/upload/addFiles';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT } from '../ui';
import { languageName } from './transcriptText';
import { MAX_SPEECH_CHARS, speak, useVoices, voicesFor } from './voicesData';
import { NotSetUp } from '../states/NotSetUp';

/**
 * AI voice for a translation: the reviewed translation read out in a chosen
 * voice. Patterns borrowed: ElevenLabs Dubbing Studio and Rask (the
 * translated script is checked and fixed line by line first, above this
 * panel in TranslationView; only then is a voice made), Descript's
 * Translate (listen before keeping it, then download or keep it with the
 * project). Research (reports/Creator tool user needs.md): AI-only dubs hold
 * viewers far worse than reviewed ones, so the voice is made from the lines
 * as the creator left them, and nothing is kept until they listen and choose.
 * Only voices that speak the language are offered; none means the panel says
 * so instead of reading it in an English accent. No cloned voices here:
 * cloning waits for the consent rules (AI trust work).
 */

type Kept = 'no' | 'adding' | 'yes' | 'failed';

export function TakeDub({ takeName, language, text, showId, reviewed }: { takeName: string; language: string; text: string; showId: string; /** The translation has lines the creator could check. */ reviewed: boolean }) {
  const { voices: all, available, error: listError } = useVoices();
  const voices = all ? voicesFor(all, language) : null;
  const [voice, setVoice] = useState('');
  const [state, setState] = useState<{ busy: boolean; error?: string; off?: boolean }>({ busy: false });
  const [made, setMade] = useState<{ file: File; url: string; from: string } | null>(null);
  const [kept, setKept] = useState<Kept>('no');
  const chosen = voices?.some((v) => v.id === voice) ? voice : voices?.[0]?.id ?? '';
  const lang = languageName(language);
  const tooLong = text.length > MAX_SPEECH_CHARS;
  // A line fixed after the voice was made: the voice no longer matches the words.
  const stale = !!made && made.from !== text;

  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url); }, [made]);

  const make = async () => {
    setState({ busy: true }); setKept('no');
    const r = await speak(text, chosen, `${takeName} (${lang} voice)`, language);
    if ('unavailable' in r) setState({ busy: false, off: true });
    else if ('error' in r) setState({ busy: false, error: r.error });
    else { setMade({ ...r, from: text }); setState({ busy: false }); }
  };
  const keep = async () => {
    if (!made) return;
    setKept('adding');
    try { await addFileToShow(made.file, showId); setKept('yes'); } catch { setKept('failed'); }
  };

  const off = !available || state.off;
  const none = !off && voices !== null && voices.length === 0;
  return (
    <section aria-label="AI voice" data-testid="take-dub" className="mt-4 rounded-[20px] bg-[#F6F7F8] p-4">
      <h3 className="flex items-center gap-1.5 text-[14px] font-semibold"><AudioLines size={14} aria-hidden /> AI voice in {lang}</h3>
      {off && <NotSetUp testId="dub-unavailable" className="mt-2 text-[14px] text-[#4A4E55]" what="AI voices" plural fallback="The translation stays as text." />}
      {none && <p data-testid="dub-no-voice" className="mt-2 text-[14px] text-[#4A4E55]">No AI voice here reads {lang} yet. The translation and its captions are ready to use.</p>}
      {!off && !none && tooLong && <p className="mt-2 text-[14px] text-[#4A4E55]">This translation is longer than {MAX_SPEECH_CHARS.toLocaleString()} characters, more than one voice can read at a time. Copy a part into a voiceover instead.</p>}
      {!off && !none && !tooLong && (
        <>
          <p className="mt-1 text-[14px] text-[#4A4E55]">{reviewed ? 'Read the lines above and fix any first: the voice reads them as you leave them. Listen, then keep it.' : 'The translation above, read out in a voice you pick. Listen first, then keep it.'}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select aria-label="Voice" data-testid="dub-voice" value={chosen} onChange={(e) => { setVoice(e.target.value); setMade(null); }} disabled={!voices?.length || state.busy} className={`${INPUT} !w-auto !py-1.5 !text-[14px]`}>
              {!voices && <option>Loading voices…</option>}
              {voices?.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.description}</option>)}
            </select>
            <button type="button" data-testid="dub-make" onClick={() => void make()} disabled={state.busy || !chosen} className={BTN_PRIMARY_SM}>
              {state.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} {state.busy ? 'Making it…' : made ? 'Make it again' : reviewed ? 'Make the voice from these lines' : `Make the ${lang} voice`}
            </button>
          </div>
        </>
      )}
      {!off && made && (
        <div className="mt-3 space-y-2">
          {stale && <p role="status" className="text-[13px] text-[#4A4E55]">You fixed a line after this voice was made. Make it again to hear the fix.</p>}
          <audio src={made.url} controls className="w-full" aria-label={`Listen to the ${lang} voice`} />
          <div className="flex flex-wrap items-center gap-2">
            <a href={made.url} download={made.file.name} className={BTN_SECONDARY}><Download size={14} aria-hidden /> Download</a>
            {kept === 'yes'
              ? <span role="status" className="inline-flex items-center gap-1.5 text-[14px]"><Check size={14} aria-hidden /> Added to the show as its own recording</span>
              : <button type="button" onClick={() => void keep()} disabled={kept === 'adding' || stale} className={`${BTN_SECONDARY} ${FOCUS}`}>{kept === 'adding' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Plus size={14} aria-hidden />} Add to this show</button>}
          </div>
          {kept === 'failed' && <p role="alert" className="text-[13px] text-[#C42A14]">It could not be added to the show. Try again, or download it.</p>}
        </div>
      )}
      {!off && (state.error || listError) && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">{state.error || listError}</p>}
    </section>
  );
}
