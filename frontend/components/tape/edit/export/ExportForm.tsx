'use client';

import { useState } from 'react';
import { AudioLines, Film, Info, Loader2, Users } from 'lucide-react';
import type { EditSource } from '@/lib/edit/api';
import { totalLength } from '@/lib/edit/doc';
import { AUDIO_FORMATS, canvasText, clock, LOUDNESS, offers4k, peopleLines, RESOLUTIONS, skippedText, videoOffer, willSkip, type AudioFormat, type ExportKind, type Loudness, type Resolution } from '@/lib/edit/exports';
import { BTN_PRIMARY, CARD_PICK } from '../../ui';
import type { EditStore } from '../useEditDoc';
import { Choice } from './Choice';
import type { Exports } from './useExports';

/**
 * Choosing what to make. Descript's and Riverside's export panels: pick the
 * kind of file first, then only the settings that kind has, with the main
 * button naming exactly what will be made. Before anything starts it says
 * what the file will be (length, picture, who is in it) and what the edit has
 * that exported files do not carry yet; nothing is found out afterwards.
 */

const KINDS: Array<{ id: ExportKind; label: string; hint: string; Icon: typeof Film }> = [
  { id: 'video', label: 'Video', hint: 'One finished MP4', Icon: Film },
  { id: 'audio', label: 'Audio', hint: 'One sound file', Icon: AudioLines },
  { id: 'tracks', label: 'Separate tracks', hint: 'One file per person', Icon: Users },
];
const LABEL = 'text-[13px] font-semibold text-black';
const HINT = 'text-[13px] leading-snug text-[#4A4E55]';
const GO: Record<ExportKind, string> = { video: 'Export video', audio: 'Export audio', tracks: 'Export separate tracks' };

function Summary({ source, store, kind, resolution }: { source: EditSource; store: EditStore; kind: ExportKind; resolution: Resolution }) {
  const people = peopleLines(source, store.doc, kind);
  return (
    <dl data-testid="export-summary" className="grid grid-cols-[76px_1fr] gap-x-3 gap-y-1.5 rounded-[14px] bg-[#F6F7F8] px-3.5 py-3 text-[13px]">
      <dt className="text-[#6B6F76]">Length</dt>
      <dd data-testid="export-length" className="font-medium tabular-nums">{clock(totalLength(store.doc))}</dd>
      {kind === 'video' && <><dt className="text-[#6B6F76]">Picture</dt><dd>{canvasText(store.doc.format, resolution)}</dd></>}
      <dt className="text-[#6B6F76]">People</dt>
      <dd>
        <ul className="space-y-0.5">
          {people.map((p) => <li key={p.id} className={p.out ? 'text-[#6B6F76]' : ''}><span className="font-medium">{p.name}</span>{p.note !== 'Included' && <span className="text-[#6B6F76]"> · {p.note}</span>}</li>)}
        </ul>
      </dd>
    </dl>
  );
}

function KindPicker({ kinds, value, onPick }: { kinds: typeof KINDS; value: ExportKind; onPick: (k: ExportKind) => void }) {
  return (
    <div role="radiogroup" aria-label="What to make" className="grid gap-2" style={{ gridTemplateColumns: `repeat(${kinds.length}, minmax(0, 1fr))` }}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const next = kinds[(kinds.findIndex((k) => k.id === value) + step + kinds.length) % kinds.length];
        onPick(next.id);
        e.currentTarget.querySelector<HTMLButtonElement>(`[data-kind="${next.id}"]`)?.focus();
      }}>
      {kinds.map((k) => (
        <button key={k.id} type="button" role="radio" data-kind={k.id} aria-checked={k.id === value} tabIndex={k.id === value ? 0 : -1} onClick={() => onPick(k.id)} className={`${CARD_PICK} px-3 py-2.5 text-left aria-checked:bg-white`}>
          <k.Icon size={17} aria-hidden />
          <span className="mt-1.5 block text-[14px] font-semibold leading-tight">{k.label}</span>
          <span className="mt-0.5 block text-[12px] leading-snug text-[#4A4E55]">{k.hint}</span>
        </button>
      ))}
    </div>
  );
}

export function ExportForm({ source, store, exports }: { source: EditSource; store: EditStore; exports: Exports }) {
  const video = videoOffer(source, store.doc);
  const fourK = offers4k(source);
  const [picked, setPicked] = useState<ExportKind>('video');
  const [resolution, setResolution] = useState<Resolution>('1080p');
  const [audioFormat, setAudioFormat] = useState<AudioFormat>('mp3');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const kind: ExportKind = picked === 'video' && !video.ok ? 'audio' : picked;
  const loudness = store.doc.audio.loudness;
  const skipped = skippedText(willSkip(store.doc, kind), false, kind);
  const unsaved = store.save !== 'saved';

  const setLoudness = (next: Loudness) => {
    if (next === loudness) return;
    store.commit({ ...store.doc, audio: { ...store.doc.audio, loudness: next } }, next === 'off' ? 'Turned loudness matching off' : `Set loudness to ${next} LUFS`);
  };
  const go = async () => {
    if (busy) return;
    setBusy(true); setProblem('');
    const wrong = await exports.start({ kind, resolution: resolution === '4k' && !fourK ? '1080p' : resolution, audioFormat });
    setProblem(wrong ?? '');
    setBusy(false);
  };

  return (
    <section aria-label="New export" className="space-y-4">
      <KindPicker kinds={KINDS.filter((k) => k.id !== 'video' || video.ok)} value={kind} onPick={(k) => { setPicked(k); setProblem(''); }} />
      {!video.ok && <p data-testid="export-no-video" className={HINT}>{video.why}</p>}

      {kind === 'video' && (
        <div className="space-y-1.5">
          <p className={LABEL}>Resolution</p>
          <Choice label="Resolution" value={resolution === '4k' && !fourK ? '1080p' : resolution} options={RESOLUTIONS.filter((r) => r.id !== '4k' || fourK)} onPick={setResolution} />
          {!fourK && <p className={HINT}>4K is not offered: nobody in this take was recorded sharper than 1080p.</p>}
        </div>
      )}
      {kind === 'audio' && (
        <div className="space-y-1.5">
          <p className={LABEL}>File type</p>
          <Choice label="File type" value={audioFormat} options={AUDIO_FORMATS} onPick={setAudioFormat} />
          <p className={HINT}>{AUDIO_FORMATS.find((f) => f.id === audioFormat)?.hint}</p>
        </div>
      )}
      {kind === 'tracks' ? (
        <p data-testid="export-tracks-hint" className={HINT}>Each person as their own file with the same cuts as this edit, in step with each other, for finishing in another editor. No mix and no layout. {store.doc.audio.enhance ? 'Sound clean-up is applied to each file; turn it off in Sound for the sound exactly as recorded.' : 'The sound is left exactly as recorded.'}</p>
      ) : (
        <div className="space-y-1.5">
          <p className={LABEL}>Loudness</p>
          <Choice label="Loudness" value={loudness} options={LOUDNESS} onPick={setLoudness} />
          <p data-testid="export-loudness-hint" className={HINT}>{LOUDNESS.find((l) => l.id === loudness)?.hint} {loudness !== 'off' && 'The whole export is brought to one even level.'}</p>
        </div>
      )}

      <Summary source={source} store={store} kind={kind} resolution={resolution === '4k' && !fourK ? '1080p' : resolution} />
      {skipped && <p data-testid="export-skipped" className="flex gap-2 rounded-[14px] border-[1.5px] border-black bg-white px-3.5 py-2.5 text-[13px] leading-snug"><Info size={15} className="mt-0.5 shrink-0" aria-hidden /><span>{skipped}</span></p>}
      {problem && <p role="alert" data-testid="export-problem" className="text-[13px] font-medium leading-snug text-[#C42A14]">{problem}</p>}
      <div className="flex items-center gap-3">
        <button type="button" data-testid="export-start" onClick={() => void go()} aria-disabled={busy} className={`${BTN_PRIMARY} aria-disabled:opacity-60`}>
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} {busy ? (unsaved ? 'Saving your changes…' : 'Starting…') : GO[kind]}
        </button>
        <p className={`${HINT} min-w-0 flex-1`}>You can close this and keep editing while it renders.</p>
      </div>
    </section>
  );
}
