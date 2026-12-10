'use client';

import { useState } from 'react';
import { Check, Download, Loader2, Pencil } from 'lucide-react';
import { api } from '@/lib/api';
import { srtOf, vttOf, type FileCue } from '@/lib/edit/subtitleFile';
import { isRtlLanguage } from '@/lib/languages/catalog';
import { BTN_SECONDARY, FOCUS, INPUT } from '../ui';
import { clock, download, languageName } from './transcriptText';
import { TakeDub } from './TakeDub';

/**
 * A translation in the Library, line by line with its times (ElevenLabs
 * Dubbing Studio's and Rask's review pattern: the original next to the
 * translation, each line fixable in place, before any voice is made). The
 * lines also make caption files in that language (SRT/VTT; right-to-left
 * lines are marked so players lay them out right to left, lib/edit/subtitleFile
 * bidiLine). Translations made before lines existed show as text.
 */

export interface TranslationLine { start: number; end: number; source: string; text: string; speaker?: string; edited?: boolean }
export interface Translation { language: string; text: string; lines?: TranslationLine[] }

const cuesOf = (lines: ReadonlyArray<TranslationLine>): FileCue[] =>
  lines.filter((l) => l.text.trim()).map((l) => ({ start: l.start, end: Math.max(l.end, l.start + 0.5), text: l.text, ...(l.speaker ? { speaker: l.speaker } : {}) }));

function LineRow({ takeId, language, line, index, onSaved }: { takeId: string; language: string; line: TranslationLine; index: number; onSaved: (line: TranslationLine, text: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(line.text);
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const rtl = isRtlLanguage(language);
  const save = async () => {
    const text = draft.replace(/\s+/g, ' ').trim();
    if (!text || text === line.text) { setEditing(false); setDraft(line.text); return; }
    setState({ busy: true });
    const r = (await api.patch(`/api/recordings/${takeId}/transcript/translations/${encodeURIComponent(language)}/lines/${index}`, { text })) as { success?: boolean; line?: TranslationLine; text?: string; message?: string };
    if (r.success && r.line) { onSaved(r.line, r.text ?? ''); setEditing(false); setState({ busy: false }); } else setState({ busy: false, error: r.message || 'The line was not saved. Try again.' });
  };
  return (
    <li data-testid="translation-line" className="grid grid-cols-[52px_minmax(0,1fr)] gap-3 rounded-[12px] px-3 py-2 hover:bg-[#F6F7F8]">
      <span className="pt-0.5 text-[13px] tabular-nums text-[#6B6F76]">{clock(line.start)}</span>
      <div className="min-w-0">
        <p className="text-[13px] text-[#6B6F76]">{line.speaker && <b className="font-semibold">{line.speaker}: </b>}{line.source}</p>
        {editing ? (
          <form className="mt-1 flex flex-col gap-1.5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <label className="sr-only" htmlFor={`line-${index}`}>Translated line at {clock(line.start)}</label>
            <textarea id={`line-${index}`} dir={rtl ? 'rtl' : 'auto'} autoFocus rows={2} maxLength={1000} value={draft} onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void save(); } if (e.key === 'Escape') { setEditing(false); setDraft(line.text); } }}
              className={`${INPUT} resize-none !py-1.5 !text-[15px]`} />
            <span className="flex items-center gap-2">
              <button type="submit" disabled={state.busy} className={BTN_SECONDARY}>{state.busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Check size={14} aria-hidden />} Save line</button>
              <button type="button" onClick={() => { setEditing(false); setDraft(line.text); }} className={`rounded text-[13px] underline ${FOCUS}`}>Cancel</button>
              {state.error && <span role="alert" className="text-[13px] text-[#C42A14]">{state.error}</span>}
            </span>
          </form>
        ) : (
          <button type="button" data-testid="translation-line-edit" onClick={() => setEditing(true)} dir={rtl ? 'rtl' : 'auto'}
            className={`group mt-0.5 flex w-full items-start gap-2 rounded text-left text-[16px] leading-relaxed ${FOCUS}`} aria-label={`Fix the line at ${clock(line.start)}: ${line.text}`}>
            <span className="min-w-0 flex-1">{line.text}</span>
            {line.edited && <span className="shrink-0 rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[11px] font-medium text-[#4A4E55]">Fixed</span>}
            <Pencil size={14} className="mt-1.5 shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
          </button>
        )}
      </div>
    </li>
  );
}

function Retranslate({ takeId, language, onDone }: { takeId: string; language: string; onDone: (t: Translation) => void }) {
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const go = async () => {
    setState({ busy: true });
    const r = (await api.post(`/api/recordings/${takeId}/transcript/translations`, { language })) as { translation?: Translation; message?: string };
    if (r.translation) { setState({ busy: false }); onDone(r.translation); } else setState({ busy: false, error: r.message || 'Could not translate it.' });
  };
  return (
    <span className="mt-2 flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => void go()} disabled={state.busy} className={BTN_SECONDARY}>{state.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Translate again</button>
      {state.error && <span role="alert" className="text-[13px] text-[#C42A14]">{state.error}</span>}
    </span>
  );
}

export function TranslationView({ takeId, takeName, showId, translation, onChange }: {
  takeId: string; takeName: string; showId: string; translation: Translation; onChange: (t: Translation) => void;
}) {
  const { language, lines } = translation;
  const base = `${takeName.replace(/[^\w\- ]+/g, '').trim() || 'transcript'}-${language}`;
  const onSaved = (i: number) => (line: TranslationLine, text: string) => {
    const next = (lines ?? []).map((l, j) => (j === i ? line : l));
    onChange({ ...translation, lines: next, text: text || translation.text });
  };
  return (
    <>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => download(`${base}.txt`, translation.text)} className={BTN_SECONDARY}><Download size={14} aria-hidden /> Text</button>
        {lines?.length ? <>
          <button type="button" data-testid="translation-srt" onClick={() => download(`${base}.srt`, srtOf(cuesOf(lines)), 'application/x-subrip')} className={BTN_SECONDARY}><Download size={14} aria-hidden /> Captions (SRT)</button>
          <button type="button" data-testid="translation-vtt" onClick={() => download(`${base}.vtt`, vttOf(cuesOf(lines)), 'text/vtt')} className={BTN_SECONDARY}><Download size={14} aria-hidden /> Captions (VTT)</button>
        </> : null}
      </div>
      {lines?.length ? (
        <>
          <p className="mt-4 text-[13px] text-[#4A4E55]">Machine translation into {languageName(language)}. Read it through and click any line to fix it; captions and the AI voice use your fixes.</p>
          <ol className="mt-2 max-h-[62vh] space-y-0.5 overflow-y-auto pr-1" lang={language}>
            {lines.map((l, i) => <LineRow key={`${l.start}-${i}`} takeId={takeId} language={language} line={l} index={i} onSaved={onSaved(i)} />)}
          </ol>
        </>
      ) : (
        <>
          <div dir="auto" lang={language} className="mt-5 whitespace-pre-wrap rounded-[20px] bg-[#F6F7F8] p-5 text-[16px] leading-relaxed">{translation.text}</div>
          <p className="mt-2 text-[13px] text-[#4A4E55]">Translated before Cue kept lines and times. Translate it again to check it line by line and make captions in {languageName(language)}.</p>
          <Retranslate takeId={takeId} language={language} onDone={onChange} />
        </>
      )}
      <TakeDub key={`${takeId}-${language}`} takeName={takeName} language={language} text={translation.text} reviewed={!!lines?.length} showId={showId} />
    </>
  );
}
