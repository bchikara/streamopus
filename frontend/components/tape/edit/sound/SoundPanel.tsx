'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Loader2, Mic, Music, Pause, Play, Upload, VolumeX, Zap } from 'lucide-react';
import { isTakeSound } from '@/lib/edit/clipAudio';
import { ClipSoundCard } from './ClipSoundCard';
import type { LibrarySound } from '@/lib/edit/soundsApi';
import { ACCEPT_AUDIO, deleteSound as deleteFromLibrary } from '@/lib/edit/soundsApi';
import { isMuted, isParked, kindOfSound, soundLength } from '@/lib/edit/sounds';
import { soundUrl } from '@/lib/edit/player/soundBed';
import { timecode } from '@/lib/edit/timeline';
import { BTN_PRIMARY_SM, FOCUS, LIST_CARD } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { addSound, forgetSound, refreshLibrary, uploadFiles, useLibrary } from './library';
import { assetAsEditorSound } from '@/lib/assets/api';
import { FromLibrary } from '@/components/tape/library/assets/FromLibrary';
import { LoadError } from '@/lib/net/loadError';
import { isReachable } from '@/lib/net/reachability';
import { LoadFailed } from '../../states/LoadFailed';
import { addAsBookend, addAtPlayhead, pickSound } from './ops';
import { SoundInspector } from './SoundInspector';
import { CleanSoundCard } from './CleanSoundCard';
import { VoiceoverCard } from '../voiceover/VoiceoverCard';

/**
 * Music and sound effects. One panel with the person's own sounds and what
 * this edit uses, as in Riverside's media panel and CapCut's and Descript's
 * audio tab: upload (or drop a file here), pick a sound, add it at the
 * playhead or as the intro or outro; the picked sound's settings sit under
 * the list (the same layers-list-plus-inspector shape as the Added panel).
 * No stock library: Cue has none, and the panel does not pretend otherwise.
 */

const SMALL = `inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;

/** Plays one library sound at a time, outside the edit (to hear it before adding it). */
function useListen() {
  const el = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  useEffect(() => () => { el.current?.pause(); }, []);
  const toggle = (s: LibrarySound) => {
    if (!el.current) { el.current = new Audio(); el.current.crossOrigin = 'use-credentials'; el.current.onended = () => setPlaying(null); }
    if (playing === s.id) { el.current.pause(); setPlaying(null); return; }
    el.current.src = soundUrl(s.src);
    void el.current.play().then(() => setPlaying(s.id)).catch(() => setPlaying(null));
  };
  return { playing, toggle };
}

function LibraryRow({ editor, s, open, onOpen, listen }: { editor: Editor; s: LibrarySound; open: boolean; onOpen: () => void; listen: ReturnType<typeof useListen> }) {
  const asset = { src: s.src, name: s.name, duration: s.duration };
  const remove = async () => {
    const r = await deleteFromLibrary(s.id);
    if (r.ok) { forgetSound(s.id); editor.store.say(`Deleted ${s.name} from your sounds`); } else editor.store.say(r.message ?? 'Could not delete it.');
  };
  return (
    <li>
      <div className={`flex items-center gap-2 px-2 py-1.5 ${open ? 'bg-[#EAF9A6]' : ''}`}>
        <button type="button" onClick={() => listen.toggle(s)} aria-label={listen.playing === s.id ? `Stop ${s.name}` : `Listen to ${s.name}`} className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white ${FOCUS}`}>
          {listen.playing === s.id ? <Pause size={12} aria-hidden /> : <Play size={12} aria-hidden />}
        </button>
        <button type="button" data-testid="edit-library-sound" aria-expanded={open} onClick={onOpen} className={`flex min-w-0 flex-1 items-center gap-2 rounded-[8px] px-1 py-1 text-left text-[13px] ${FOCUS}`}>
          <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
          <span className="shrink-0 tabular-nums text-[12px] text-[#6B6F76]">{timecode(s.duration)}</span>
        </button>
        <button type="button" data-testid="edit-library-add" onClick={() => addAtPlayhead(editor, asset)} title="Add at the playhead" className={SMALL}>Add</button>
      </div>
      {open && (
        <div className="flex flex-wrap gap-1.5 px-2 pb-2 pl-11">
          <button type="button" onClick={() => addAsBookend(editor, asset, 'intro')} className={SMALL}>Use as intro</button>
          <button type="button" onClick={() => addAsBookend(editor, asset, 'outro')} className={SMALL}>Use as outro</button>
          <button type="button" onClick={() => void remove()} className={SMALL}>Delete from my sounds</button>
        </div>
      )}
    </li>
  );
}

function InEdit({ editor }: { editor: Editor }) {
  const { store, selection } = editor;
  const doc = store.doc;
  if (doc.sounds.length === 0) return null;
  return (
    <section aria-label="Sounds in this edit">
      <h3 className="mb-1.5 px-1 text-[12px] font-semibold text-[#6B6F76]">In this edit</h3>
      <ul className={`${LIST_CARD} overflow-hidden !rounded-[16px]`}>
        {[...doc.sounds].sort((a, b) => a.at - b.at).map((s) => {
          const on = selection?.kind === 'sound' && selection.id === s.id;
          const Icon = isTakeSound(s) || kindOfSound(s) === 'voice' ? Mic : kindOfSound(s) === 'music' ? Music : Zap;
          const parked = isParked(doc, s);
          return (
            <li key={s.id}>
              <button type="button" data-testid="edit-sound-item" aria-pressed={on} onClick={() => pickSound(editor, s.id, true)} className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] ${on ? 'bg-[#EAF9A6]' : 'hover:bg-[#F6F7F8]'} ${FOCUS}`}>
                <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-[7px] ${on ? 'bg-[#C7F000]' : 'bg-[#F1F2F4]'}`}><Icon size={13} aria-hidden /></span>
                <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                {isMuted(s) && <VolumeX size={13} aria-label="Muted" className="shrink-0 text-[#6B6F76]" />}
                <span className="shrink-0 tabular-nums text-[12px] text-[#6B6F76]">{parked ? 'Cut' : `${timecode(s.at)} to ${timecode(s.at + soundLength(s))}`}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function SoundPanel({ editor }: { editor: Editor }) {
  const { store, selection } = editor;
  const lib = useLibrary();
  const listen = useListen();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const picked = selection?.kind === 'sound' ? store.doc.sounds.find((s) => s.id === selection.id) : undefined;
  const clip = selection?.kind === 'clip' ? store.doc.clips.find((c) => c.id === selection.id) : undefined;
  const send = (files: File[]) => {
    if (files.length === 0) return;
    setProblem('');
    void uploadFiles(files, (sound, message) => { if (sound) { setOpen(sound.id); store.say(`Uploaded ${sound.name}. Add it at the playhead, or use it as the intro or outro.`); } else setProblem(message ?? 'Could not upload that sound.'); });
  };
  const drop = (e: DragEvent) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); send(Array.from(e.dataTransfer.files)); };
  return (
    <div className="flex min-h-full flex-col" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={drop}>
      <div className="space-y-3 p-3">
        {clip && <ClipSoundCard key={clip.id} editor={editor} clip={clip} />}
        <VoiceoverCard editor={editor} />
        <CleanSoundCard editor={editor} />
        <input ref={input} type="file" multiple accept={ACCEPT_AUDIO} data-testid="edit-sound-file" className="sr-only" tabIndex={-1} onChange={(e) => { send(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        <button type="button" onClick={() => input.current?.click()} className={`${BTN_PRIMARY_SM} w-full`}><Upload size={15} aria-hidden /> Upload music or a sound</button>
        <FromLibrary want="sound" use={async (a) => {
          const r = await assetAsEditorSound(a.id);
          if (!r.ok) return r.message;
          addSound(r.value);
          setOpen(r.value.id);
          store.say(`${r.value.name} is in your sounds. Add it at the playhead, or use it as the intro or outro.`);
          return null;
        }} />
        <p className="px-1 text-[12px] leading-snug text-[#6B6F76]">MP3, WAV, M4A, AAC or OGG, up to 50 MB. Music starts at 15% and is lowered under speech; effects play at full volume.</p>
        {lib.uploading.map((u) => (
          <p key={u.id} role="status" className="flex items-center gap-2 px-1 text-[13px]"><Loader2 size={13} className="animate-spin" aria-hidden /> Uploading {u.name}… {Math.round(u.progress * 100)}%</p>
        ))}
        {problem && <p role="alert" data-testid="edit-sound-problem" className="rounded-[10px] bg-[#FFF1EE] px-3 py-2 text-[13px] text-[#7A1A0B]">{problem}</p>}
        <InEdit editor={editor} />
        <section aria-label="Your sounds">
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold text-[#6B6F76]">Your sounds</h3>
          {lib.status === 'loading' && lib.sounds.length === 0 && <p className="px-1 text-[13px] text-[#6B6F76]">Loading your sounds…</p>}
          {lib.status === 'failed' && lib.sounds.length === 0 && <LoadFailed error={new LoadError(isReachable() ? 'server' : 'offline')} what="your sounds" onRetry={refreshLibrary} compact />}
          {lib.status === 'ready' && lib.sounds.length === 0 && <p className="px-1 text-[13px] leading-snug text-[#4A4E55]">No sounds yet. Upload music, an effect or a voiceover and it stays here for every edit.</p>}
          {lib.sounds.length > 0 && (
            <ul className={`${LIST_CARD} overflow-hidden !rounded-[16px]`}>
              {lib.sounds.map((s) => <LibraryRow key={s.id} editor={editor} s={s} open={open === s.id} onOpen={() => setOpen(open === s.id ? null : s.id)} listen={listen} />)}
            </ul>
          )}
        </section>
      </div>
      {picked && <SoundInspector key={picked.id} editor={editor} sound={picked} />}
    </div>
  );
}
