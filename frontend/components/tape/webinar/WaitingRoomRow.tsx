import { useEffect, useRef, useState } from 'react';
import { Loader2, Pause, Play, Upload } from 'lucide-react';
import { ACCEPT_AUDIO, listSounds, uploadSound, type LibrarySound } from '@/lib/edit/soundsApi';
import { MUSIC_BEDS, type MusicBed } from '@/lib/webinar/musicBeds';
import { BTN_SECONDARY, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { useWaitingMusic } from './waiting/useWaitingMusic';
import type { WaitingMusicKind, WaitingRoomSettings } from './api';

/**
 * The waiting room in Registration (Webex's lobby music, BigMarker's waiting
 * room chat, Livestorm's countdown): when the starting-soon scene opens, the
 * music loop and its volume, and whether registrants may chat before the show.
 * Music is one of Cue's own beds (made in the browser, free to use) or one of
 * the host's uploaded sounds; Preview plays a bed here at the chosen volume.
 */

export interface WaitingDraft { wrOpens: string; wrChat: boolean; musicKind: WaitingMusicKind; musicBed: MusicBed; musicSound: string; musicVolume: number }

export const waitingDraftOf = (w: WaitingRoomSettings | undefined): WaitingDraft => ({
  wrOpens: String(w?.opensMin ?? 15), wrChat: w?.chat ?? true, musicKind: w?.music.kind ?? 'bed',
  musicBed: w?.music.bed ?? 'calm', musicSound: w?.music.soundId ?? '', musicVolume: w?.music.volume ?? 40,
});

export const waitingPatchOf = (d: WaitingDraft) => ({
  waitingRoom: {
    opensMin: Number(d.wrOpens) || 15, chat: d.wrChat,
    music: { kind: d.musicKind === 'upload' && !d.musicSound ? 'none' : d.musicKind, bed: d.musicBed, soundId: d.musicSound || null, volume: d.musicVolume },
  },
});

const KINDS: Array<{ id: WaitingMusicKind; label: string }> = [{ id: 'bed', label: 'Cue music' }, { id: 'upload', label: 'Your sound' }, { id: 'none', label: 'None' }];

function BedPicker({ d, set }: { d: WaitingDraft; set: (p: Partial<WaitingDraft>) => void }) {
  const preview = useWaitingMusic({ kind: 'bed', bed: d.musicBed, volume: d.musicVolume }, '');
  const { on, toggle, setVolume } = preview;
  useEffect(() => { setVolume(d.musicVolume); }, [d.musicVolume, setVolume]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Music" value={d.musicBed} onChange={(e) => set({ musicBed: e.target.value as MusicBed })} className={`${INPUT} max-w-[240px]`}>
        {MUSIC_BEDS.map((b) => <option key={b.id} value={b.id}>{b.name}: {b.hint}</option>)}
      </select>
      <button type="button" aria-pressed={on} onClick={toggle} className={BTN_SECONDARY}>{on ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />} {on ? 'Stop' : 'Preview'}</button>
    </div>
  );
}

function SoundPicker({ d, set }: { d: WaitingDraft; set: (p: Partial<WaitingDraft>) => void }) {
  const [sounds, setSounds] = useState<LibrarySound[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => { void listSounds().then((s) => setSounds(s ?? [])); }, []);
  const add = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setNote('');
    const r = await uploadSound(file, file.name.replace(/\.[a-z0-9]{2,4}$/i, ''));
    if (r.sound) { setSounds((cur) => [r.sound as LibrarySound, ...(cur ?? [])]); set({ musicSound: r.sound.id }); } else setNote(r.message ?? 'Could not upload that sound.');
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Your sound" value={d.musicSound} onChange={(e) => set({ musicSound: e.target.value })} className={`${INPUT} max-w-[280px]`}>
          <option value="">{sounds === null ? 'Loading your sounds' : sounds.length ? 'Choose a sound' : 'No sounds yet'}</option>
          {(sounds ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className={BTN_SECONDARY}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} aria-hidden="true" />} Upload</button>
        <input ref={input} type="file" accept={ACCEPT_AUDIO} hidden onChange={(e) => void add(e.target.files?.[0])} />
      </div>
      <p className="text-[13px] text-[#4A4E55]">Use music you have the rights to play in public. It loops until the show starts.</p>
      {note && <p role="status" className="text-[13px] text-[#4A4E55]">{note}</p>}
    </div>
  );
}

export function WaitingRoomRow({ d, set, audienceChat }: { d: WaitingDraft; set: (p: Partial<WaitingDraft>) => void; audienceChat: boolean }) {
  return (
    <div className="space-y-3 p-4 sm:p-5" data-testid="waiting-room-settings">
      <p className="text-[15px] font-semibold">Waiting room</p>
      <p className="text-[14px] text-[#4A4E55]">Before the show, the watch page shows a Starting soon scene with a countdown and music. It switches to the show by itself when you go live, and the music stops.</p>
      <label className="block text-[14px]"><span className="mb-1 block text-[#4A4E55]">Opens before the start (minutes)</span>
        <input type="number" min={5} max={120} aria-label="Waiting room opens, minutes before the start" value={d.wrOpens} onChange={(e) => set({ wrOpens: e.target.value })} className={`${INPUT} max-w-[180px]`} />
      </label>
      <div role="radiogroup" aria-label="Waiting room music" className={`${SEGMENTED} w-fit`}>
        {KINDS.map((k) => <button key={k.id} type="button" role="radio" aria-checked={d.musicKind === k.id} onClick={() => set({ musicKind: k.id })} className={SEGMENT}>{k.label}</button>)}
      </div>
      {d.musicKind === 'bed' && <BedPicker d={d} set={set} />}
      {d.musicKind === 'upload' && <SoundPicker d={d} set={set} />}
      {d.musicKind !== 'none' && (
        <label className="flex items-center gap-3 text-[14px]"><span className="text-[#4A4E55]">Volume</span>
          <input type="range" min={0} max={100} step={5} aria-label="Music volume" value={d.musicVolume} onChange={(e) => set({ musicVolume: Number(e.target.value) })} className="w-40 accent-black" />
          <span className="tabular-nums">{d.musicVolume}</span>
        </label>
      )}
      <label className="flex items-center gap-2 text-[14px]">
        <input type="checkbox" checked={d.wrChat} disabled={!audienceChat} onChange={(e) => set({ wrChat: e.target.checked })} className="h-4 w-4 accent-black" />
        Registrants can chat before the show {audienceChat ? '' : '(turn on attendee chat above)'}
      </label>
    </div>
  );
}
