'use client';

import { useState } from 'react';
import { AudioLines, Clapperboard, Film, Image as ImageIcon, Info, Loader2, Repeat, Users } from 'lucide-react';
import type { EditSource } from '@/lib/edit/api';
import { totalLength } from '@/lib/edit/doc';
import { withFormat } from '@/lib/edit/overlays';
import { AUDIO_FORMATS, canvasPixels, canvasText, clock, LOUDNESS, offers4k, peopleLines, RESOLUTIONS, skippedText, videoOffer, willSkip, type AudioFormat, type ExportKind, type Loudness, type Resolution, type TimelineFormat } from '@/lib/edit/exports';
import { CODECS, codecsOffered, gifEstimate, gifProblem, gifSize, isProCodec, presetOf, PRESETS, rangeText, rateOf, sizeWarning, sourceFps, stamp, TRACK_CODECS, videoEstimate, type Codec, type EditedRange, type GifRate, type GifWidth, type Preset, type Quality, type RateChoice } from '@/lib/edit/exportOptions';
import { BTN_PRIMARY, CARD_PICK } from '../../ui';
import type { EditStore } from '../useEditDoc';
import { Choice } from './Choice';
import { ChaptersToggle, CodecPicker, GifSettings, PartPicker, PresetRow, RatePicker, StillNote, TimelineSettings } from './ExportOptions';
import { useFourK } from './useFourK';
import { CaptionsSection, useExportCaptions, type ExportText } from './ExportCaptions';
import type { Exports } from './useExports';
import { BookendChoice } from '../../bookends/BookendChoice';
import type { BookendChoice as BookendPick } from '@/lib/bookends/api';

/**
 * Choosing what to make. Descript's and Riverside's export panels: pick the
 * kind of file first, then only the settings that kind has, with the main
 * button naming exactly what will be made. Before anything starts it says
 * what the file will be (length, picture, who is in it) and what the edit has
 * that exported files do not carry yet; nothing is found out afterwards.
 * Presets, frame rate, a part, a still and a GIF: ExportOptions.tsx.
 */

/** Where the editor was when the sheet opened: the playhead, the part picked on the timeline, how many chapters the take has, and what captions and transcripts are made from. */
export interface ExportWhere { at: number; range: EditedRange | null; chapters: number; text?: ExportText }

const KINDS: Array<{ id: ExportKind; label: string; hint: string; Icon: typeof Film }> = [
  { id: 'video', label: 'Video', hint: 'MP4, MOV or WebM', Icon: Film },
  { id: 'audio', label: 'Audio', hint: 'One sound file', Icon: AudioLines },
  { id: 'tracks', label: 'Separate tracks', hint: 'One file per person', Icon: Users },
  { id: 'still', label: 'Still frame', hint: 'PNG at the playhead', Icon: ImageIcon },
  { id: 'gif', label: 'GIF', hint: 'Up to 15 seconds', Icon: Repeat },
  { id: 'timeline', label: 'Timeline', hint: 'For Premiere, Resolve or Final Cut', Icon: Clapperboard },
];
const PICTURE_KINDS: ExportKind[] = ['video', 'still', 'gif'];
const LABEL = 'text-[13px] font-semibold text-black';
const HINT = 'text-[13px] leading-snug text-[#4A4E55]';
const GO: Record<ExportKind, string> = { video: 'Export video', audio: 'Export audio', tracks: 'Export separate tracks', still: 'Export still frame', gif: 'Export GIF', timeline: 'Export timeline' };
/** Who is in it: in a timeline everyone gets their own tracks, as in separate tracks. */
const peopleKind = (kind: ExportKind): ExportKind => (PICTURE_KINDS.includes(kind) ? 'video' : kind === 'timeline' ? 'tracks' : kind);
const NO_WHERE: ExportWhere = { at: 0, range: null, chapters: 0 };
/** Separate tracks are each person's own camera: sized as 1080p for the estimate. */
const TRACK_PIXELS = 1920 * 1080;

function Summary({ source, store, kind, resolution, lines }: { source: EditSource; store: EditStore; kind: ExportKind; resolution: Resolution; lines: Array<[string, string]> }) {
  const people = peopleLines(source, store.doc, peopleKind(kind));
  return (
    <dl data-testid="export-summary" className="grid grid-cols-[76px_1fr] gap-x-3 gap-y-1.5 rounded-[14px] bg-[#F6F7F8] px-3.5 py-3 text-[13px]">
      {lines.map(([k, v]) => <div key={k} className="contents"><dt className="text-[#6B6F76]">{k}</dt><dd data-testid={k === 'Length' ? 'export-length' : undefined} className="font-medium tabular-nums">{v}</dd></div>)}
      {(kind === 'video' || kind === 'still') && <><dt className="text-[#6B6F76]">Picture</dt><dd>{canvasText(store.doc.format, resolution)}</dd></>}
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
    <div role="radiogroup" aria-label="What to make" className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(3, kinds.length)}, minmax(0, 1fr))` }}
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

/** Everything the form holds, and the preset that sets several of them at once. */
function useChoices(store: EditStore, where: ExportWhere, fourK: boolean) {
  // An edit set up by a template starts from its export preset (lib/edit/templates.ts).
  const [start] = useState(() => PRESETS.find((p) => p.id === store.doc.exportPreset));
  const [picked, setPicked] = useState<ExportKind>(start?.kind ?? 'video');
  const [resolution, setResolution] = useState<Resolution>(start?.resolution ?? '1080p');
  const [audioFormat, setAudioFormat] = useState<AudioFormat>(start?.audioFormat ?? 'mp3');
  const [rate, setRate] = useState<RateChoice>(start?.rate ?? 30);
  const [part, setPart] = useState(false);
  const [gifRate, setGifRate] = useState<GifRate>(15);
  const [gifWidth, setGifWidth] = useState<GifWidth>(480);
  const [chapters, setChapters] = useState(where.chapters > 0);
  const [timelineFormat, setTimelineFormat] = useState<TimelineFormat>('xml');
  const [withMedia, setWithMedia] = useState(false);
  const [codec, setCodec] = useState<Codec>('h264');
  const [quality, setQuality] = useState<Quality>('standard');
  const setLoudness = (next: Loudness) => {
    if (next === store.doc.audio.loudness) return;
    store.commit({ ...store.doc, audio: { ...store.doc.audio, loudness: next } }, next === 'off' ? 'Turned loudness matching off' : `Set loudness to ${next} LUFS`);
  };
  /** A preset: the canvas through the editor's own canvas change (titles and layers refit), loudness on the edit, the rest on this form. */
  const applyPreset = (p: Preset) => {
    setPicked(p.kind);
    // Every platform preset is an MP4 (H.264).
    if (p.kind === 'video') setCodec('h264');
    if (p.resolution) setResolution(p.resolution);
    if (p.rate) setRate(p.rate);
    if (p.audioFormat) setAudioFormat(p.audioFormat);
    setChapters(p.chapters && where.chapters > 0);
    let next = store.doc;
    if (p.format && next.format !== p.format) next = withFormat(next, p.format);
    if (next.audio.loudness !== p.loudness) next = { ...next, audio: { ...next.audio, loudness: p.loudness } };
    if (next !== store.doc) store.commit(next, `Set the edit up for ${p.label}`);
  };
  return {
    picked, setPicked, resolution: resolution === '4k' && !fourK ? '1080p' as Resolution : resolution, setResolution, audioFormat, setAudioFormat, rate, setRate,
    part: part && where.range !== null, setPart, gifRate, setGifRate, gifWidth, setGifWidth, chapters, setChapters, setLoudness, applyPreset,
    timelineFormat, setTimelineFormat, withMedia, setWithMedia, codec, setCodec, quality, setQuality,
  };
}

export function ExportForm({ source, store, exports, where = NO_WHERE }: { source: EditSource; store: EditStore; exports: Exports; where?: ExportWhere }) {
  const video = videoOffer(source, store.doc);
  const sharp = useFourK(exports.editId, exports.saved?.rev, offers4k(source, store.doc));
  const fourK = sharp.ok;
  const fps = sourceFps(source);
  const c = useChoices(store, where, fourK);
  const captions = useExportCaptions(where.text, store.doc);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [bookends, setBookends] = useState<BookendPick>('show');
  const kind: ExportKind = PICTURE_KINDS.includes(c.picked) && !video.ok ? 'audio' : c.picked;
  const loudness = store.doc.audio.loudness;
  const total = totalLength(store.doc);
  const range = c.part ? where.range : null;
  const gifBlock = kind === 'gif' ? gifProblem(range, total) : '';
  const skipped = skippedText(willSkip(store.doc, kind), false, kind);
  const unsaved = store.save !== 'saved';
  // A codec the server turned out not to make falls back to H.264; separate tracks take only H.264, ProRes or DNxHR.
  const offeredCodec = codecsOffered(sharp.codecs ?? null).some((x) => x.id === c.codec) && (kind !== 'tracks' || TRACK_CODECS.includes(c.codec));
  const codec: Codec = offeredCodec ? c.codec : 'h264';
  const lockedCodec = (sharp.locked ?? []).includes(codec) && (kind === 'video' || kind === 'tracks');
  const preset = presetOf({ kind, format: store.doc.format, resolution: c.resolution, rate: c.rate, audioFormat: c.audioFormat, loudness, codec });
  const chapterKind = kind === 'video' || kind === 'timeline' || (kind === 'audio' && c.audioFormat !== 'wav');
  const withChapters = c.chapters && where.chapters > 0 && chapterKind;
  const length = range ? range.to - range.from : total;

  const go = async () => {
    if (busy || gifBlock || lockedCodec) return;
    setBusy(true); setProblem('');
    const wrong = await exports.start({
      kind, resolution: c.resolution, audioFormat: c.audioFormat, ...(kind === 'video' ? { rate: c.rate, codec, quality: c.quality } : {}), ...(kind === 'tracks' ? { codec, quality: c.quality } : {}), ...(range && kind !== 'still' && kind !== 'tracks' ? { range } : {}),
      ...(kind === 'still' ? { at: where.at } : {}), ...(kind === 'gif' ? { gifRate: c.gifRate, gifWidth: c.gifWidth } : {}), ...(withChapters ? { chapters: true } : {}), ...(preset ? { preset } : {}),
      ...(kind === 'timeline' ? { timelineFormat: c.timelineFormat, withMedia: c.withMedia } : {}),
      subtitles: captions.choice(kind), ...(kind === 'audio' || kind === 'video' ? { bookends } : {}),
    });
    setProblem(wrong ?? '');
    setBusy(false);
  };
  const lines: Array<[string, string]> = kind === 'still'
    ? [['Frame', stamp(where.at, true)]]
    : [['Length', `${clock(kind === 'tracks' ? total : length)}${range && kind !== 'tracks' ? ` (${rangeText(range)})` : ''}`], ...(kind === 'video' ? [['Frame rate', `${rateOf(c.rate, fps)} fps`], ['File', `${CODECS.find((x) => x.id === codec)?.ext.toUpperCase()} (${CODECS.find((x) => x.id === codec)?.label})`]] as Array<[string, string]> : [])];

  return (
    <section aria-label="New export" className="space-y-4">
      {video.ok && <PresetRow active={preset} onPick={c.applyPreset} chapters={where.chapters > 0} />}
      <KindPicker kinds={KINDS.filter((k) => !PICTURE_KINDS.includes(k.id) || video.ok)} value={kind} onPick={(k) => { c.setPicked(k); setProblem(''); }} />
      {!video.ok && <p data-testid="export-no-video" className={HINT}>{video.why}</p>}

      {(kind === 'video' || kind === 'still') && (
        <div className="space-y-1.5">
          <p className={LABEL}>Resolution</p>
          <Choice label="Resolution" value={c.resolution} options={RESOLUTIONS.filter((r) => r.id !== '4k' || fourK)} onPick={c.setResolution} />
          {!fourK && <p data-testid="export-4k-hint" className={HINT}>{sharp.why ?? '4K needs every picture in the edit at 1440p or sharper.'}</p>}
        </div>
      )}
      {kind === 'video' && <RatePicker value={c.rate} onPick={c.setRate} source={fps} />}
      {kind === 'video' && <CodecPicker codec={codec} quality={c.quality} onCodec={c.setCodec} onQuality={c.setQuality} offered={sharp.codecs ?? null} locked={sharp.locked} lockedWhy={sharp.lockedWhy}
        estimate={videoEstimate(length, canvasPixels(store.doc.format, c.resolution), rateOf(c.rate, fps), codec, c.quality)} warning={sizeWarning(length, canvasPixels(store.doc.format, c.resolution), rateOf(c.rate, fps), codec, c.quality)} />}
      {kind === 'tracks' && <CodecPicker codec={codec} quality={c.quality} onCodec={c.setCodec} onQuality={c.setQuality} offered={sharp.codecs ?? null} only={TRACK_CODECS} locked={sharp.locked} lockedWhy={sharp.lockedWhy}
        estimate={`${videoEstimate(total, TRACK_PIXELS, fps ?? 30, codec, c.quality)} for each camera`} warning={isProCodec(codec) ? sizeWarning(total, TRACK_PIXELS, fps ?? 30, codec, c.quality)?.replace(/^(Very large|Large) file: about/, '$1 files: about') ?? null : null} />}
      {kind === 'still' && <StillNote at={where.at} />}
      {(kind === 'video' || kind === 'audio' || kind === 'gif') && <PartPicker range={where.range} part={c.part} onPart={c.setPart} total={total} forGif={kind === 'gif'} />}
      {kind === 'gif' && <GifSettings rate={c.gifRate} width={c.gifWidth} onRate={c.setGifRate} onWidth={c.setGifWidth} size={gifSize(store.doc.format, c.gifWidth)} estimate={gifEstimate(Math.min(length, 15), c.gifWidth, c.gifRate, store.doc.format)} />}
      {kind === 'audio' && (
        <div className="space-y-1.5">
          <p className={LABEL}>File type</p>
          <Choice label="File type" value={c.audioFormat} options={AUDIO_FORMATS} onPick={c.setAudioFormat} />
          <p className={HINT}>{AUDIO_FORMATS.find((f) => f.id === c.audioFormat)?.hint}</p>
        </div>
      )}
      {kind === 'tracks' && (
        <p data-testid="export-tracks-hint" className={HINT}>Each person as their own file with the same cuts as this edit, in step with each other, for finishing in another editor. No mix and no layout. {store.doc.audio.enhance ? 'Sound clean-up is applied to each file; turn it off in Sound for the sound exactly as recorded.' : 'The sound is left exactly as recorded.'}</p>
      )}
      {(kind === 'video' || kind === 'audio') && (
        <div className="space-y-1.5">
          <p className={LABEL}>Loudness</p>
          <Choice label="Loudness" value={loudness} options={LOUDNESS} onPick={c.setLoudness} />
          <p data-testid="export-loudness-hint" className={HINT}>{LOUDNESS.find((l) => l.id === loudness)?.hint} {loudness !== 'off' && 'The whole export is brought to one even level.'}</p>
        </div>
      )}
      {(kind === 'video' || kind === 'audio') && !c.part && <BookendChoice showId={source.showId} picture={kind === 'video'} value={bookends} onChange={setBookends} preview={{ kind: 'take', id: source.recordingId }} />}
      {kind === 'timeline' && <TimelineSettings format={c.timelineFormat} onFormat={c.setTimelineFormat} withMedia={c.withMedia} onMedia={c.setWithMedia} />}
      {where.chapters > 0 && chapterKind && <ChaptersToggle on={c.chapters} onChange={c.setChapters} count={where.chapters} />}
      <CaptionsSection c={captions} kind={kind} burned={store.doc.captions.on} name={store.name} text={where.text} />

      <Summary source={source} store={store} kind={kind} resolution={c.resolution} lines={lines} />
      {skipped && <p data-testid="export-skipped" className="flex gap-2 rounded-[14px] border-[1.5px] border-black bg-white px-3.5 py-2.5 text-[13px] leading-snug"><Info size={15} className="mt-0.5 shrink-0" aria-hidden /><span>{skipped}</span></p>}
      {gifBlock && <p data-testid="export-gif-problem" className="flex gap-2 rounded-[14px] border-[1.5px] border-black bg-white px-3.5 py-2.5 text-[13px] leading-snug"><Info size={15} className="mt-0.5 shrink-0" aria-hidden /><span>{gifBlock}</span></p>}
      {problem && <p role="alert" data-testid="export-problem" className="text-[13px] font-medium leading-snug text-[#C42A14]">{problem}</p>}
      <div className="flex items-center gap-3">
        <button type="button" data-testid="export-start" onClick={() => void go()} aria-disabled={busy || Boolean(gifBlock) || lockedCodec} className={`${BTN_PRIMARY} aria-disabled:opacity-60`}>
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} {busy ? (unsaved ? 'Saving your changes…' : 'Starting…') : GO[kind]}
        </button>
        <p className={`${HINT} min-w-0 flex-1`}>You can close this and keep editing while it renders.</p>
      </div>
    </section>
  );
}
