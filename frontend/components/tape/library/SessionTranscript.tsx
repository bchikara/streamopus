'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Loader2, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { failureOf } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS, INPUT } from '../ui';
import { trackUrl, type Moment, type SessionTake } from './data';
import { SelectionClip } from '../clips/SelectionClip';
import { TakeChapters } from './TakeChapters';
import { TakeMarks } from './TakeMarks';
import { TakeMetadata } from './TakeMetadata';
import { TakeRepurpose } from './repurpose/TakeRepurpose';
import { clock, download, languageName, LANGUAGES, toLines, toText, type Line, type Word } from './transcriptText';
import { TakeDownloads } from './TakeDownloads';
import { TakeTranscriptText } from './TakeTranscriptText';
import { TakeDub } from './TakeDub';
import { UNAVAILABLE } from './voicesData';
import type { WordChange } from '@/lib/edit/captionFixes';
import { showSpeakers, type SpeakerEntry } from '@/lib/edit/speakers';
import { NotSetUp } from '../states/NotSetUp';

/**
 * A take's transcript beside its video (Loom and Riverside put it on the
 * right): click a line to jump there, the line being spoken is marked, search,
 * copy, download (captions as SRT or VTT, the transcript as text, Markdown or
 * Word: TakeDownloads.tsx), read it in another language and hear the
 * translation in an AI voice (TakeDub.tsx). Speaker names,
 * merges and spelling fixes are made in the text (TakeTranscriptText.tsx) and
 * every copy and download shows them.
 * Select words and "Make a clip" (Descript's and Riverside's selection
 * toolbar, clips/SelectionClip.tsx) adds that stretch to Moments.
 * Translations are whole text without timings, so they read as paragraphs
 * rather than pretending to line up word by word.
 */

interface Translation { language: string; text: string }
/** `automatic`/`note`: an added file's automatic transcript, and why it did not start (plan or AI minutes) when it did not. */
interface Data { status: string; transcript: { language: string; words: Word[]; translations: Translation[]; speakers?: SpeakerEntry[]; fillers?: Array<[number, number]> } | null; automatic?: string; note?: string; progress?: number; /** False when translation is not set up on this server. */ canTranslate?: boolean; /** False when transcription is not set up on this server. */ canTranscribe?: boolean }

function useTranscript(takeId: string) {
  const q = useApiData<Data>(`transcript:${takeId}`, async () => {
    const r = await api.get(`/api/recordings/${takeId}/transcript`);
    if (!r.success) throw failureOf(r);
    const b = r as { success?: boolean } & Partial<Data>;
    return { status: b.status ?? 'none', transcript: b.transcript ?? null, automatic: b.automatic, note: b.note, progress: b.progress, canTranslate: b.canTranslate, canTranscribe: b.canTranscribe };
  });
  const data = q.data ?? null;
  const load = q.retry;
  // While it is being written, look again every few seconds.
  const busy = data?.status === 'queued' || data?.status === 'processing';
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(load, 5000);
    return () => window.clearInterval(t);
  }, [busy, load]);
  const set = q.setData;
  const setData = useCallback((fn: (d: Data | null) => Data | null) => set((d) => fn(d ?? null) ?? (d as Data)), [set]);
  return { data, setData, load, q };
}

function mark(text: string, q: string) {
  if (!q) return text;
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'));
  return parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded bg-[#C7F000] px-0.5 text-black">{p}</mark> : p));
}

/** `ready` false: no speech-to-text provider on this server, so one calm grey line instead of the button (as AI writing does without a key). */
function Start({ takeId, status, note, ready, onStarted }: { takeId: string; status: string; note?: string; ready: boolean; onStarted: () => void }) {
  const [state, setState] = useState<{ busy: boolean; error?: string; off?: boolean }>({ busy: false });
  const start = async () => {
    setState({ busy: true });
    const r = (await api.post(`/api/recordings/${takeId}/transcript`)) as { success?: boolean; code?: string; message?: string };
    if (r.success) onStarted(); else if (r.code === UNAVAILABLE) setState({ busy: false, off: true }); else setState({ busy: false, error: r.message || 'Could not start the transcript.' });
  };
  if (!ready || state.off) {
    return (
      <div className="rounded-[20px] bg-[#F6F7F8] p-6">
        <p className="text-[17px] font-medium">No transcript for this take yet.</p>
        <NotSetUp testId="transcribe-unavailable" className="mt-1 text-[15px] text-[#4A4E55]" what="Transcription" fallback="Your recording is safe; the transcript can be made once it is." />
      </div>
    );
  }
  return (
    <div className="rounded-[20px] bg-[#F6F7F8] p-6">
      <p className="text-[17px] font-medium">{status === 'error' ? 'The transcript didn’t finish.' : 'No transcript for this take yet.'}</p>
      <p className="mt-1 text-[15px] text-[#4A4E55]">Cue writes down everything said, with times, so you can search it, quote it and make subtitles.</p>
      {note && <p className="mt-2 text-[14px] text-[#4A4E55]">It did not start by itself: {note}</p>}
      <button type="button" onClick={() => void start()} disabled={state.busy} className={`mt-4 ${BTN_PRIMARY}`}>
        {state.busy && <Loader2 size={16} className="animate-spin" aria-hidden />} {status === 'error' ? 'Try again' : 'Make the transcript'}
      </button>
      {state.error && <p role="alert" className="mt-3 text-[14px] text-[#C42A14]">{state.error}</p>}
    </div>
  );
}

/** Translate on the server; when translation is not set up there, one calm grey line instead of the picker (as AI writing does without a key). */
function TranslateTo({ takeId, have, ready, onDone }: { takeId: string; have: string[]; ready: boolean; onDone: (t: Translation) => void }) {
  const [state, setState] = useState<{ busy: boolean; error?: string; off?: boolean }>({ busy: false });
  const go = async (language: string) => {
    if (!language) return;
    setState({ busy: true });
    const r = (await api.post(`/api/recordings/${takeId}/transcript/translations`, { language })) as { success?: boolean; code?: string; message?: string; translation?: Translation };
    if (r.translation) { setState({ busy: false }); onDone(r.translation); } else if (r.code === UNAVAILABLE) setState({ busy: false, off: true }); else setState({ busy: false, error: r.message || 'Could not translate it.' });
  };
  if (!ready || state.off) return <NotSetUp inline testId="translate-unavailable" what="Translation" />;
  return (
    <span className="inline-flex items-center gap-2">
      <select aria-label="Translate to" value="" disabled={state.busy} onChange={(e) => void go(e.target.value)} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[14px] ${FOCUS}`}>
        <option value="">{state.busy ? 'Translating…' : 'Translate to…'}</option>
        {LANGUAGES.filter(([c]) => !have.includes(c)).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
      </select>
      {state.error && <span role="alert" className="text-[13px] text-[#C42A14]">{state.error}</span>}
    </span>
  );
}

export function SessionTranscript({ take, people, showId, onClipMade, onOpenMoments }: {
  take: SessionTake; people: number; /** Where an AI voice is kept when added. */ showId: string;
  /** A clip made from selected words (clips/SelectionClip), and the way to Moments from its confirmation. */
  onClipMade?: (m: Moment) => void; onOpenMoments?: () => void;
}) {
  const { data, setData, load, q: txQ } = useTranscript(take.id);
  const wordsBox = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLMediaElement | null>(null);
  const setMedia = (el: HTMLMediaElement | null) => { video.current = el; };
  const [now, setNow] = useState(0);
  const [q, setQ] = useState('');
  const [lang, setLang] = useState('');
  const [copied, setCopied] = useState(false);
  const [files, setFiles] = useState(false);
  const playable = take.tracks.find((t) => t.type === 'video' && t.status === 'ready' && t.source !== 'screen') ?? take.tracks.find((t) => t.status === 'ready' && (t.type === 'video' || t.type === 'audio'));

  const t = data?.transcript;
  // Speakers as the owner named and merged them; the stored labels stay on each word (speakerId).
  const shownWords = useMemo<Word[]>(() => (t ? showSpeakers(t.words, t.speakers) : []), [t]);
  const lines = useMemo<Line[]>(() => toLines(shownWords), [shownWords]);
  const onWords = useCallback((changes: ReadonlyArray<WordChange>) => setData((d) => {
    if (!d?.transcript) return d;
    const words = [...d.transcript.words];
    for (const c of changes) if (words[c.i]) words[c.i] = { ...words[c.i], text: c.to };
    return { ...d, transcript: { ...d.transcript, words } };
  }), [setData]);
  const onSpeakers = useCallback((list: SpeakerEntry[]) => setData((d) => (d?.transcript ? { ...d, transcript: { ...d.transcript, speakers: list } } : d)), [setData]);
  const translation = t?.translations.find((x) => x.language === lang);
  const shown = q ? lines.filter((l) => l.text.toLowerCase().includes(q.toLowerCase())) : lines;
  const current = lines.findIndex((l) => now >= l.start && now < l.end + 0.6);

  const seek = (sec: number) => { const v = video.current; if (!v) return; v.currentTime = sec; void v.play().catch(() => undefined); };
  const copy = () => { void navigator.clipboard.writeText(translation ? translation.text : toText(lines)).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }); };
  const base = take.name.replace(/[^\w\- ]+/g, '').trim() || 'transcript';

  const player = playable
    ? playable.type === 'video'
      ? <video ref={setMedia} key={playable.id} src={trackUrl(playable.id)} controls preload="metadata" onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} className="aspect-video w-full rounded-[20px] bg-[#2B2E33]" />
      : <audio ref={setMedia} key={playable.id} src={trackUrl(playable.id)} controls onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} className="w-full" />
    : <div className="grid aspect-video w-full place-items-center rounded-[20px] bg-[#2B2E33] text-[15px] text-white/70">This take has nothing to play yet.</div>;

  return (
    <>
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
      <div className="lg:sticky lg:top-24 lg:self-start">
        {player}
        <TakeMarks takeId={take.id} onSeek={seek} />
        <TakeChapters takeId={take.id} now={now} transcriptStatus={data?.status ?? 'none'} onSeek={seek} />
        <TakeMetadata takeId={take.id} transcriptStatus={data?.status ?? 'none'} />
      </div>
      <section aria-label="Transcript" className="min-w-0">
        {!data && !txQ.error && <LinesSkeleton label="Loading the transcript" lines={10} />}
        {!data && txQ.error && <LoadFailed error={txQ.error} what="the transcript" onRetry={load} compact />}
        {data && !t && (data.status === 'queued' || data.status === 'processing') && (
          <div className="rounded-[20px] bg-[#F6F7F8] p-6" role="status">
            <p className="flex items-center gap-2 text-[17px] font-medium"><Loader2 size={17} className="animate-spin" aria-hidden /> Writing the transcript{typeof data.progress === 'number' && data.progress > 0 ? <span data-testid="transcript-progress" className="tabular-nums text-[#4A4E55]">· {data.progress}%</span> : null}</p>
            <p className="mt-1 text-[15px] text-[#4A4E55]">It takes about half as long as the recording. You can leave this page; it will be here when you come back.</p>
          </div>
        )}
        {data && !t && ['none', 'pending', 'error'].includes(data.status) && <Start takeId={take.id} status={data.status} ready={data.canTranscribe !== false} note={data.automatic === 'refused' || data.automatic === 'failed' ? data.note : undefined} onStarted={() => void load()} />}

        {t && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value)} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[14px] font-medium ${FOCUS}`}>
                <option value="">{languageName(t.language)} (spoken)</option>
                {t.translations.map((x) => <option key={x.language} value={x.language}>{languageName(x.language)}</option>)}
              </select>
              <TranslateTo takeId={take.id} ready={data?.canTranslate !== false} have={[t.language, ...t.translations.map((x) => x.language)]} onDone={(tr) => { setData((d) => d && d.transcript ? { ...d, transcript: { ...d.transcript, translations: [...d.transcript.translations.filter((x) => x.language !== tr.language), tr] } } : d); setLang(tr.language); }} />
              <span className="ml-auto flex gap-2">
                <button type="button" onClick={copy} className={BTN_SECONDARY}>{copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? 'Copied' : 'Copy'}</button>
              </span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {translation
                ? <button type="button" onClick={() => download(`${base}-${lang}.txt`, translation.text)} className={BTN_SECONDARY}><Download size={14} aria-hidden /> Text</button>
                : <button type="button" data-testid="take-files-open" aria-expanded={files} onClick={() => setFiles((v) => !v)} className={BTN_SECONDARY}><Download size={14} aria-hidden /> Download</button>}
            </div>
            {files && !translation && <div className="mt-3"><TakeDownloads takeId={take.id} name={take.name} words={shownWords} /></div>}
            {people > 1 && !lines.some((l) => l.speaker) && <p className="mt-3 text-[13px] text-[#6B6F76]">Made before Cue transcribed each person separately, so other voices may be missing. Make it again to get everyone with names.</p>}

            {t.words.length === 0 ? (
              <p className="mt-5 rounded-[20px] bg-[#F6F7F8] p-5 text-[15px] text-[#4A4E55]">No speech was found in this take.</p>
            ) : translation ? (
              <>
                <div className="mt-5 whitespace-pre-wrap rounded-[20px] bg-[#F6F7F8] p-5 text-[16px] leading-relaxed">{translation.text}</div>
                <TakeDub key={`${take.id}-${lang}`} takeName={take.name} language={lang} text={translation.text} showId={showId} />
              </>
            ) : (
              <>
                <label className="relative mt-5 block">
                  <span className="sr-only">Search the transcript</span>
                  <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#6B6F76]" aria-hidden />
                  <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search what was said" className={`${INPUT} pl-9`} />
                </label>
                {q && <p className="mt-2 text-[13px] text-[#6B6F76]" role="status">{shown.length} {shown.length === 1 ? 'line' : 'lines'} with “{q}”</p>}
                {q ? (
                  <ol className="mt-3 max-h-[62vh] space-y-1 overflow-y-auto pr-1">
                    {shown.map((l) => (
                      <li key={`${l.start}-${l.from}`}>
                        <button type="button" onClick={() => seek(l.start)} className={`grid w-full grid-cols-[52px_minmax(0,1fr)] gap-3 rounded-[12px] px-3 py-2 text-left text-[15px] leading-relaxed hover:bg-[#F6F7F8] ${FOCUS}`}>
                          <span className="pt-0.5 text-[13px] tabular-nums text-[#6B6F76]">{clock(l.start)}</span>
                          <span>{l.speaker && <b className="font-semibold">{l.speaker}: </b>}{mark(l.text, q)}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div ref={wordsBox}>
                    <SelectionClip box={wordsBox} words={shownWords} recordingId={take.id} onMade={onClipMade} onOpen={onOpenMoments} />
                    <TakeTranscriptText takeId={take.id} words={shownWords} lines={lines} speakers={t.speakers ?? []} fillers={t.fillers} current={current} onSeek={seek} onWords={onWords} onSpeakers={onSpeakers} />
                  </div>
                )}
              </>
            )}
          </>
        )}
      </section>
    </div>
    <TakeRepurpose takeId={take.id} takeName={take.name} transcriptStatus={data?.status ?? 'none'} />
    </>
  );
}
