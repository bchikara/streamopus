'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, Download, Loader2 } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS } from '../ui';
import { applyThumbnail, coverSrc, downloadThumbnail } from '@/lib/thumbnails/api';
import { KIND_LABEL, sizeText, warningText, type Design, type ThumbInfo, type ThumbKind } from '@/lib/thumbnails/design';
import { FramePicker } from './FramePicker';
import { DesignPanel } from './DesignPanel';
import { useThumbnailDesigner, type PreviewState } from './useThumbnailDesigner';

/**
 * Thumbnail designer for takes, edits, exports, podcast episodes and clips.
 * Pattern from YouTube Studio (auto stills plus your own) and Canva's brand
 * kit covers: the live picture is the page's centre and every control redraws
 * it; the brand kit is applied before the person touches anything, so a good
 * cover is "pick a frame, check the words, Set". The contrast note sits under
 * the picture as one calm line (Figma's contrast hint), never blocking, and
 * goes away when the change that fixes it lands. Set as thumbnail confirms in
 * place with the stored size; the file always fits YouTube's 2 MB.
 */

type Saving = { status: 'idle' } | { status: 'busy'; what: 'set' | 'png' | 'jpg' } | { status: 'done'; text: string } | { status: 'failed'; text: string };

function PreviewBox({ design, preview, info }: { design: Design; preview: PreviewState; info: ThumbInfo }) {
  const size = info.options.sizes[design.aspect];
  const tall = design.aspect === '9:16';
  return (
    <figure className={`mx-auto w-full ${tall ? 'max-w-[300px]' : design.aspect === '1:1' ? 'max-w-[480px]' : ''}`}>
      <div className="relative overflow-hidden rounded-[20px] bg-[#2B2E33]" style={{ aspectRatio: `${size.w} / ${size.h}` }}>
        {preview.status === 'ready' && (
          // eslint-disable-next-line @next/next/no-img-element -- an object URL of the server's drawing
          <img data-testid="thumb-preview" src={preview.preview.url} alt="Thumbnail preview" className="h-full w-full object-cover" />
        )}
        {(preview.status === 'drawing' || preview.status === 'idle') && <div aria-hidden className="absolute inset-0 animate-pulse bg-[#3A3D42]" />}
        {preview.status === 'failed' && <p className="absolute inset-0 grid place-items-center p-6 text-center text-[14px] text-white/80">{preview.message}</p>}
      </div>
      <figcaption className="mt-2 text-[13px] text-[#4A4E55]">{size.w} x {size.h}, saved under {sizeText(info.options.maxBytes)} for YouTube.</figcaption>
    </figure>
  );
}

function Actions({ kind, id, info, design, ready }: { kind: ThumbKind; id: string; info: ThumbInfo; design: Design; ready: boolean }) {
  const [saving, setSaving] = useState<Saving>({ status: 'idle' });
  const [cover, setCover] = useState<string | null>(info.current);
  const busy = saving.status === 'busy';
  const set = async () => {
    setSaving({ status: 'busy', what: 'set' });
    const r = await applyThumbnail(kind, id, design);
    if (!r.ok) { setSaving({ status: 'failed', text: r.status === 403 ? r.message : 'The thumbnail could not be set. Try again.' }); return; }
    setCover(r.value.url);
    const episode = r.value.episodeImage === true ? ' and written into the episode file' : r.value.episodeImage === false ? '. It could not be written into the episode file itself' : '';
    setSaving({ status: 'done', text: `Set as this ${KIND_LABEL[kind]}'s thumbnail${episode} (${sizeText(r.value.bytes)}).` });
  };
  const save = async (format: 'png' | 'jpg') => {
    setSaving({ status: 'busy', what: format });
    const r = await downloadThumbnail(kind, id, design, format, info.name);
    if (!r.ok) { setSaving({ status: 'failed', text: r.message }); return; }
    setSaving({ status: 'done', text: r.value.converted ? `Saved as JPG (${sizeText(r.value.bytes)}): as PNG it was over 2 MB.` : `Saved ${r.value.name} (${sizeText(r.value.bytes)}).` });
  };
  const spin = (what: 'set' | 'png' | 'jpg') => saving.status === 'busy' && saving.what === what;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" data-testid="thumb-apply" onClick={() => void set()} disabled={busy || !ready} className={BTN_PRIMARY}>
          {spin('set') ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Check size={16} aria-hidden />} Set as thumbnail
        </button>
        <button type="button" data-testid="thumb-download-png" onClick={() => void save('png')} disabled={busy || !ready} className={BTN_SECONDARY}>
          {spin('png') ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Download size={15} aria-hidden />} PNG
        </button>
        <button type="button" data-testid="thumb-download-jpg" onClick={() => void save('jpg')} disabled={busy || !ready} className={BTN_SECONDARY}>
          {spin('jpg') ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Download size={15} aria-hidden />} JPG
        </button>
      </div>
      <p aria-live="polite" data-testid="thumb-status" className={`text-[14px] ${saving.status === 'failed' ? 'font-medium text-[#C42A14]' : 'text-[#4A4E55]'}`}>
        {saving.status === 'done' || saving.status === 'failed' ? saving.text : ''}
      </p>
      {cover && (
        <div className="flex items-center gap-3 text-[13px] text-[#4A4E55]">
          {/* eslint-disable-next-line @next/next/no-img-element -- the stored cover from the API */}
          <img src={coverSrc(cover)} alt="Current thumbnail" className="h-12 w-auto rounded-[8px] border border-[#E3E5E8]" />
          Current thumbnail
        </div>
      )}
      {kind === 'episode' && info.episode && !info.episode.embeds && <p className="text-[13px] text-[#4A4E55]">This episode file type cannot hold a picture; the thumbnail is kept with the export.</p>}
    </div>
  );
}

function Body({ kind, id }: { kind: ThumbKind; id: string }) {
  const d = useThumbnailDesigner(kind, id);
  if (d.infoState.status === 'loading') return <div aria-busy="true" className="mt-8 h-[420px] animate-pulse rounded-[20px] bg-[#F6F7F8]" />;
  if (d.infoState.status === 'missing') return <p className="mt-8 text-[17px]">This {KIND_LABEL[kind]} isn’t in your library. It may have been deleted.</p>;
  if (d.infoState.status === 'failed') {
    return <div className="mt-8 rounded-[16px] bg-[#F6F7F8] p-5 text-[15px]"><p>Couldn’t load this {KIND_LABEL[kind]}. {d.infoState.message}</p><button type="button" onClick={d.reload} className={`mt-3 ${BTN_SECONDARY}`}>Try again</button></div>;
  }
  const info = d.infoState.info;
  const notes = warningText(d.preview.status === 'ready' ? d.preview.preview.info : null);
  return (
    <div className="mt-6 grid gap-10 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-5">
        {d.design ? <PreviewBox design={d.design} preview={d.preview} info={info} /> : <div aria-busy="true" className="aspect-video animate-pulse rounded-[20px] bg-[#E3E5E8]" />}
        {notes.map((n) => <p key={n} data-testid="thumb-warning" role="status" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px] text-[#2B2E33]">{n}</p>)}
        {d.design && <Actions kind={kind} id={id} info={info} design={d.design} ready={d.preview.status === 'ready'} />}
        <section aria-labelledby="thumb-frame-h">
          <h2 id="thumb-frame-h" className="mb-2 text-[14px] font-semibold">Frame</h2>
          <FramePicker kind={kind} id={id} range={info.source} picks={d.picks} t={d.design?.t ?? null} onPick={d.pick} onRetry={d.retryPicks} />
        </section>
      </div>
      <aside>{d.design && <DesignPanel info={info} design={d.design} onChange={d.change} />}</aside>
    </div>
  );
}

export function ThumbnailDesigner({ kind, id }: { kind: ThumbKind; id: string }) {
  const router = useRouter();
  const back = () => { if (window.history.length > 1) router.back(); else router.push('/dashboard/library'); };
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="library" onSearch={() => { window.location.href = '/dashboard/library'; }} />
      <main className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-8 sm:pt-10">
        <button type="button" onClick={back} className={`inline-flex items-center gap-1.5 rounded text-[15px] text-[#4A4E55] hover:text-black ${FOCUS}`}><ArrowLeft size={16} aria-hidden /> Back</button>
        <h1 className="mt-3 font-tape-display text-[clamp(2rem,3.6vw,3rem)] font-medium leading-[1] tracking-[-0.03em]">Thumbnail</h1>
        <Body kind={kind} id={id} />
      </main>
    </div>
  );
}
