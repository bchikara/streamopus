'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { Upload } from 'lucide-react';
import { addFileToShow, looksLikeMedia, MAX_GB, MEDIA_ACCEPT } from '@/lib/upload/addFiles';
import { uploadsShow, getAutoResults } from '@/lib/tools/api';
import { uploadKey, type ToolId } from '@/lib/tools/registry';
import { logger } from '@/lib/logger';
import { BTN_SECONDARY, FOCUS } from '../ui';
import { ToolChooser } from './ToolChooser';

/**
 * Drop a file (Riverside's upload, Adobe Express Quick Actions): drop any
 * video or audio file and it goes into the Library's "Uploads" show, no show
 * to pick first; then the small chooser (ToolChooser) offers every tool on it.
 * The drop zone stays a quiet strip inside the page, never a pop-up. While it
 * uploads the bar fills; the upload tray in the corner keeps it going if the
 * person leaves. States: idle, dragging over, uploading, in (chooser), failed.
 */

type Phase = { kind: 'idle' } | { kind: 'uploading'; name: string; pct: number } | { kind: 'in'; name: string; id: string | null } | { kind: 'failed'; message: string };

export function DropFile({ only, compact = false, autoOpen = false }: { only?: ToolId; compact?: boolean; autoOpen?: boolean }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [over, setOver] = useState(false);
  const [auto, setAuto] = useState<boolean | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const send = async (files: FileList | File[] | null) => {
    const file = Array.from(files ?? []).find(looksLikeMedia);
    if (!file) { setPhase({ kind: 'failed', message: 'Drop a video or audio file.' }); return; }
    if (file.size > MAX_GB * 1024 ** 3) { setPhase({ kind: 'failed', message: `Files can be up to ${MAX_GB} GB.` }); return; }
    setPhase({ kind: 'uploading', name: file.name, pct: 0 });
    const show = await uploadsShow();
    if ('error' in show) { setPhase({ kind: 'failed', message: show.error }); return; }
    try {
      const id = await addFileToShow(file, show.id, (pct) => setPhase({ kind: 'uploading', name: file.name, pct }), { projectName: show.name });
      setPhase({ kind: 'in', name: file.name.replace(/\.[^.]+$/, ''), id });
      void getAutoResults().then(setAuto).catch(() => undefined);
    } catch (e) {
      logger.warn('Dropped file not added', { err: String(e) });
      setPhase({ kind: 'failed', message: e instanceof Error ? e.message : 'The file did not upload. Try again.' });
    }
  };

  if (phase.kind === 'in') {
    return (
      <section aria-label="Your file" data-testid="drop-file-in" className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-[16px] font-semibold">{phase.name} is in your Library.</p>
            <p className="text-[14px] text-[#4A4E55]">{auto === false ? 'Pick what you want. Automatic transcripts are off in Settings.' : 'The transcript and clips start by themselves. Pick anything else below.'}</p>
          </div>
          <button type="button" onClick={() => setPhase({ kind: 'idle' })} className={BTN_SECONDARY}>Add another</button>
        </div>
        {phase.id
          ? <ToolChooser recording={{ key: uploadKey(phase.id), id: phase.id, name: phase.name }} only={only} />
          : <Link href="/dashboard/library" className={`text-[14px] underline ${FOCUS}`}>Open it in your Library</Link>}
      </section>
    );
  }

  const uploading = phase.kind === 'uploading';
  return (
    <div
      data-testid="drop-file"
      onDragOver={(e) => { e.preventDefault(); if (!uploading) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!uploading) void send(e.dataTransfer.files); }}
      className={`rounded-[20px] border-2 border-dashed ${over ? 'border-black bg-[#F6F7F8]' : 'border-[#C9CDD2]'} ${compact ? 'flex flex-wrap items-center gap-3 px-4 py-3' : 'grid place-items-center px-6 py-8 text-center'}`}
    >
      {!compact && <Upload size={22} aria-hidden />}
      <div className={compact ? 'min-w-0 flex-1' : 'mt-2'}>
        <p className="text-[15px] font-medium">{uploading ? `Adding ${phase.name}` : 'Drop a video or audio file'}</p>
        {uploading
          ? <div className="mt-2 h-1.5 w-full min-w-[160px] overflow-hidden rounded-full bg-[#E3E5E8]" role="progressbar" aria-valuenow={Math.round(phase.pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`${phase.name} upload`}><div className="h-full rounded-full bg-black transition-[width]" style={{ width: `${phase.pct}%` }} /></div>
          : <p className="mt-0.5 text-[13px] text-[#6B6F76]">Get a transcript, clips, captions, clean audio, chapters or a translation. No show needed.</p>}
        {phase.kind === 'failed' && <p role="alert" className="mt-1 text-[13px] text-[#C42A14]">{phase.message}</p>}
      </div>
      {!uploading && (
        <button type="button" autoFocus={autoOpen} onClick={() => input.current?.click()} className={`${compact ? '' : 'mt-3'} ${BTN_SECONDARY}`}>
          <Upload size={14} aria-hidden /> {phase.kind === 'failed' ? 'Choose another' : 'Choose a file'}
        </button>
      )}
      <input ref={input} type="file" accept={MEDIA_ACCEPT} hidden data-testid="drop-file-input" onChange={(e) => { void send(e.target.files); e.target.value = ''; }} />
    </div>
  );
}
