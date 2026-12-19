'use client';

import { memo, useEffect, useMemo, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import { Mic, MicOff, Music, Volume2, VolumeX, Waves } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { LIST_CARD } from '@/components/tape/ui';
import { useParticipant, useParticipants, useStudioActions } from '@/contexts/studioStores';
import { MixMinusRow } from './MixMinusRow';
import { watchLevel } from '@/lib/audio/levelMeter';
import { BUS_MAX, fromPercent, levelOf, PERSON_MAX, personOf, toDb, toPercent, type ChannelMix, type MixSet } from '@/lib/audio/programMix';
import { useMicTracks, useMixer, useProgramMeter } from './useMixer';

/**
 * The live Mixer for the host and producers (tracker live-audio-mixer). Patterns borrowed:
 * StreamYard's per-guest volume changes the broadcast only, never the guest's own audio; Discord's
 * per-user slider runs to 200% on the person's own row; OBS and vMix give each source a strip
 * (meter, fader, mute) and a master with a peak light. So: one row per person on stage plus the
 * soundboard, music and master; meters move after the fader (what the stream hears); a single calm
 * clipping line appears only while the program clips and clears itself. Everything here changes the
 * stream and the program recording, never anyone's own recording, and the panel says so once.
 * Guests do not get this panel: they see only their own mic meter.
 */

const ROW = 'flex items-center gap-2.5 px-3 py-2.5';
const MUTE = 'grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px] border-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-black';

/** A level bar fed by one track's loudness, drawn after the fader (rms x level), without re-rendering. */
function TrackMeter({ track, level, testId }: { track: MediaStreamTrack | null; level: number; testId: string }) {
  const bar = useRef<HTMLDivElement | null>(null);
  const lv = useRef(level);
  useEffect(() => { lv.current = level; }, [level]);
  useEffect(() => {
    if (!track) return;
    return watchLevel(track, (rms) => {
      const db = toDb(rms * lv.current * 1.41);
      const el = bar.current;
      if (el) { el.style.transform = `scaleX(${Math.max(0, (db + 60) / 60)})`; el.dataset.db = db.toFixed(1); }
    });
  }, [track]);
  return (
    <div aria-hidden className="h-1.5 w-full overflow-hidden rounded-full bg-[#E3E5E8]">
      <div ref={bar} data-testid={testId} data-db="-60" className="h-full origin-left rounded-full bg-[#C7F000] ring-1 ring-black/20" style={{ transform: 'scaleX(0)' }} />
    </div>
  );
}

function Fader({ label, value, max, onChange }: { label: string; value: ChannelMix; max: number; onChange: (gain: number) => void }) {
  return (
    <input
      type="range" min={0} max={Math.round(max * 100)} step={1} value={toPercent(value.gain)} aria-label={`${label} level`}
      aria-valuetext={`${toPercent(value.gain)} percent${value.muted ? ', muted' : ''}`}
      onChange={(e) => onChange(fromPercent(Number(e.currentTarget.value), max))}
      className="h-6 w-full cursor-pointer accent-black"
    />
  );
}

function MuteButton({ label, muted, onToggle, Icon, OffIcon }: { label: string; muted: boolean; onToggle: () => void; Icon: typeof Mic; OffIcon: typeof Mic }) {
  return (
    <button type="button" aria-pressed={muted} aria-label={muted ? `Unmute ${label} in the program` : `Mute ${label} in the program`} onClick={onToggle}
      className={`${MUTE} ${muted ? 'bg-[#FF3B1F] text-white' : 'bg-white text-black hover:bg-[#F6F7F8]'}`}>
      {muted ? <OffIcon size={15} aria-hidden /> : <Icon size={15} aria-hidden />}
    </button>
  );
}

const Strip = memo(function Strip({ id, name, value, max, track, onSet, Icon, OffIcon }: {
  id: string; name: string; value: ChannelMix; max: number; track?: MediaStreamTrack | null;
  onSet: (c: { gain?: number; muted?: boolean }) => void; Icon: typeof Mic; OffIcon: typeof Mic;
}) {
  return (
    <li className={ROW} data-testid={`mixer-row-${id}`}>
      <MuteButton label={name} muted={value.muted} onToggle={() => onSet({ muted: !value.muted })} Icon={Icon} OffIcon={OffIcon} />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex items-baseline justify-between gap-2 text-[14px]">
          <span className="truncate font-medium">{name}</span>
          <span className="shrink-0 text-[12px] tabular-nums text-[#4A4E55]">{value.muted ? 'Muted' : `${toPercent(value.gain)}%`}</span>
        </p>
        <Fader label={name} value={value} max={max} onChange={(gain) => onSet({ gain })} />
        {track !== undefined && <TrackMeter track={track} level={levelOf(value)} testId={`mixer-meter-${id}`} />}
      </div>
    </li>
  );
});

/** This browser's own person: not in the participants store, so their name comes from here. */
export interface MixerMe { id: string; name: string }

function PersonStrip({ userId, value, onSet, me, track }: { userId: string; value: ChannelMix; onSet: (c: MixSet) => void; me?: MixerMe; track: MediaStreamTrack | null }) {
  const p = useParticipant(userId);
  const mine = me?.id === userId;
  const set = (c: { gain?: number; muted?: boolean }) => onSet({ target: 'person', person: userId, ...c });
  return <Strip id={userId} name={mine ? `${me.name} (you)` : p?.userName || 'Guest'} value={value} max={PERSON_MAX} track={track} onSet={set} Icon={Mic} OffIcon={MicOff} />;
}

/** The program level and the clipping line, measured from this browser's copy of the program voices. */
function MasterMeter({ voices, master, onSet, value }: { voices: Array<{ id: string; track: MediaStreamTrack; level: number }>; master: number; value: ChannelMix; onSet: (c: { gain?: number; muted?: boolean }) => void }) {
  const { meter, clipping } = useProgramMeter(voices, master);
  return (
    <section aria-label="Program" className="space-y-2">
      <ul className={LIST_CARD}>
        <li className={ROW} data-testid="mixer-row-master">
          <MuteButton label="the program" muted={value.muted} onToggle={() => onSet({ muted: !value.muted })} Icon={Volume2} OffIcon={VolumeX} />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="flex items-baseline justify-between gap-2 text-[14px]"><span className="font-semibold">Master</span><span className="text-[12px] tabular-nums text-[#4A4E55]">{value.muted ? 'Muted' : `${toPercent(value.gain)}%`}</span></p>
            <Fader label="Master" value={value} max={BUS_MAX} onChange={(gain) => onSet({ gain })} />
            <div aria-hidden className="h-2 w-full overflow-hidden rounded-full bg-[#E3E5E8]">
              <div ref={meter} data-testid="program-meter" data-db="-60" className={`h-full origin-left rounded-full ${clipping ? 'bg-[#FF3B1F]' : 'bg-[#C7F000] ring-1 ring-black/20'}`} style={{ transform: 'scaleX(var(--fill, 0))' }} />
            </div>
          </div>
        </li>
      </ul>
      <p role="status" aria-live="polite" data-testid="mixer-clipping" className={`px-1 text-[13px] ${clipping ? 'font-medium text-[#C42A14]' : 'sr-only'}`}>
        {clipping ? 'The program is clipping. Lower the loudest person or the master.' : ''}
      </p>
    </section>
  );
}

export function MixerPanel({ isOpen, onClose, socket, sessionId, me }: { isOpen: boolean; onClose: () => void; socket: Socket | null; sessionId: string; me?: MixerMe }) {
  const { mix, change, error, stage } = useMixer(socket, sessionId);
  const everyone = useParticipants();
  const { getRoom } = useStudioActions();
  const onStage = useMemo(() => stage.filter((id) => everyone.has(id) || id === me?.id), [stage, everyone, me?.id]);
  const mics = useMicTracks(getRoom, onStage);
  const voices = useMemo(() => onStage.flatMap((id) => {
    const track = mics.get(id);
    return track ? [{ id, track, level: levelOf(personOf(mix, id)) }] : [];
  }), [onStage, mics, mix]);
  const bus = (target: 'board' | 'music') => (c: { gain?: number; muted?: boolean }) => change({ target, ...c });
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" docked title="Mixer">
      <div className="space-y-4 bg-[#F6F7F8] p-3 pb-6" data-testid="mixer-panel">
        <p className="px-1 text-[13px] leading-snug text-[#4A4E55]">Sets how loud each source is in the stream and the program recording. Everyone&apos;s own recording stays as recorded.</p>
        <MasterMeter voices={voices} master={levelOf(mix.master)} value={mix.master} onSet={(c) => change({ target: 'master', ...c })} />
        <section aria-label="People on stage" className="space-y-2">
          <h3 className="px-1 text-[13px] font-semibold">People on stage</h3>
          {onStage.length === 0
            ? <p className="px-1 text-[13px] text-[#4A4E55]">Nobody is on stage yet.</p>
            : <ul className={LIST_CARD}>{onStage.map((id) => <PersonStrip key={id} userId={id} value={personOf(mix, id)} onSet={change} me={me} track={mics.get(id) ?? null} />)}</ul>}
        </section>
        <section aria-label="Sounds" className="space-y-2">
          <h3 className="px-1 text-[13px] font-semibold">Sounds</h3>
          <ul className={LIST_CARD}>
            <Strip id="board" name="Soundboard" value={mix.board} max={BUS_MAX} onSet={bus('board')} Icon={Waves} OffIcon={VolumeX} />
            <Strip id="music" name="Music and clips" value={mix.music} max={BUS_MAX} onSet={bus('music')} Icon={Music} OffIcon={VolumeX} />
          </ul>
        </section>
        <MixMinusRow socket={socket} sessionId={sessionId} />
        {error && <p role="alert" className="px-1 text-[13px] font-medium text-[#C42A14]">{error}</p>}
      </div>
    </Sheet>
  );
}
