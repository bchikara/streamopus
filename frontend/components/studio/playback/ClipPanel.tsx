'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Film, Music, Upload } from 'lucide-react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { BTN_SECONDARY, LIST_CARD } from '@/components/tape/ui';
import { canControlPlayback, clock, hasEnded } from '@/lib/stage/playback';
import { ClipTransport } from './ClipTransport';
import { loadLibrary, measureDuration, sendClip, uploadClip, useClip, useServerNow, type ClipRequest, type SceneFile, type ShowFile } from './clipApi';

/**
 * Clips: play a video or sound file into the live show (StreamYard's "video
 * clips", vMix's media list, OBS's media source). Pick one the scenes already
 * use, a file added to this show, or upload a new one; it plays on the stream,
 * in the finished-show recording and for everyone in the studio, in step.
 * Host and producers only; a guest never sees this.
 */

type Row = { key: string; name: string; kind: 'video' | 'audio'; durationMs: number; load: (play: boolean) => ClipRequest | Promise<ClipRequest> };

function rowsOf(lib: { scene: SceneFile[]; show: ShowFile[] }): Row[] {
  const show: Row[] = lib.show.map((f) => ({ key: `show-${f.recordingId}`, name: f.name, kind: f.kind, durationMs: f.durationMs, load: (play) => ({ op: 'load', from: 'show', recordingId: f.recordingId, play }) }));
  const scene: Row[] = lib.scene.map((f) => ({
    key: `scene-${f.src}`, name: f.name, kind: f.kind, durationMs: 0,
    load: async (play) => ({ op: 'load', from: 'asset', src: f.src, name: f.name, durationMs: await measureDuration(f.src, f.kind), play }),
  }));
  return [...show, ...scene];
}

function ClipRow({ row, onPlay, busy }: { row: Row; onPlay: () => void; busy: boolean }) {
  const Icon = row.kind === 'video' ? Film : Music;
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <Icon className="h-4 w-4 shrink-0 text-[#4A4E55]" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-[14px] text-black" title={row.name}>{row.name}</span>
      {row.durationMs > 0 && <span className="tabular-nums text-[12px] text-[#4A4E55]">{clock(row.durationMs)}</span>}
      <button type="button" disabled={busy} onClick={onPlay} className={`${BTN_SECONDARY} px-3 py-1 text-[13px]`} aria-label={`Play ${row.name}`}>Play</button>
    </li>
  );
}

function useClipActions(sessionId: string | null) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const send = useCallback(async (req: ClipRequest | Promise<ClipRequest>) => {
    if (!sessionId) return;
    setBusy(true);
    setNote(null);
    const refused = await sendClip(sessionId, await req);
    setBusy(false);
    if (refused) setNote(refused);
  }, [sessionId]);
  return { busy, note, setNote, send };
}

function UploadButton({ onUploaded, onError }: { onUploaded: (f: SceneFile) => void; onError: (m: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const pick = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setUploading(true);
    try { onUploaded(await uploadClip(file)); } catch (e) { onError(e instanceof Error ? e.message : 'Upload failed. Try again.'); }
    setUploading(false);
    if (input.current) input.current.value = '';
  };
  return (
    <>
      <input ref={input} type="file" accept="video/mp4,video/webm,audio/*" className="sr-only" aria-label="Upload a clip" onChange={(e) => void pick(e.target.files)} />
      <button type="button" disabled={uploading} onClick={() => input.current?.click()} className={BTN_SECONDARY} data-testid="clip-upload">
        <Upload className="h-4 w-4" aria-hidden />{uploading ? 'Uploading…' : 'Upload a clip'}
      </button>
    </>
  );
}

export function ClipPanel() {
  const { sessionId, role } = useResilientStudio();
  const { media, offset } = useClip(sessionId);
  const now = useServerNow(offset, Boolean(media?.playing));
  const { busy, note, setNote, send } = useClipActions(sessionId);
  const [rows, setRows] = useState<Row[] | null>(null);
  const allowed = canControlPlayback(role);

  useEffect(() => {
    if (!sessionId || !allowed) return;
    let live = true;
    void loadLibrary(sessionId).then((lib) => { if (live) setRows(lib ? rowsOf(lib) : []); });
    return () => { live = false; };
  }, [sessionId, allowed]);

  if (!allowed) return null;
  const uploaded = (f: SceneFile) => void send(rowsOf({ scene: [f], show: [] })[0].load(true));
  return (
    <section aria-labelledby="clips-title" className="flex-shrink-0 border-b-[1.5px] border-black px-4 py-3" data-testid="clip-panel">
      <div className="flex items-center justify-between gap-2">
        <h3 id="clips-title" className="font-tape-display text-[16px] font-medium text-black">Clips</h3>
        {media?.item && media.playing && !hasEnded(media, now) && <span className="rounded-full bg-[#C7F000] px-2 py-0.5 text-[12px] font-medium text-black">On air</span>}
      </div>
      <p className="mt-0.5 text-[13px] text-[#4A4E55]">Play a video or sound into the show. Everyone hears it, and the stream plays it in step.</p>
      {media?.item && <div className="mt-3"><ClipTransport media={media} now={now} busy={busy} send={(r) => void send(r)} /></div>}
      <div className="mt-3 flex items-center gap-2">
        <UploadButton onUploaded={uploaded} onError={setNote} />
      </div>
      {note && <p role="status" className="mt-2 text-[13px] text-black">{note}</p>}
      {rows && rows.length > 0 && (
        <ul className={`mt-3 max-h-[30vh] overflow-y-auto ${LIST_CARD}`} aria-label="Clips you can play">
          {rows.map((row) => <ClipRow key={row.key} row={row} busy={busy} onPlay={() => void send(row.load(true))} />)}
        </ul>
      )}
      {rows && rows.length === 0 && <p className="mt-2 text-[13px] text-[#4A4E55]">No clips yet. Upload one, or add videos to your scenes or files to this show.</p>}
    </section>
  );
}
