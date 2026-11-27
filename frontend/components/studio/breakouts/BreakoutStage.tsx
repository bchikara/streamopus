'use client';

import { useEffect, useRef } from 'react';
import { ArrowLeft, LayoutGrid, Mic, MicOff, Video, VideoOff } from 'lucide-react';
import { useParticipants, useStudioActions, useStudioState } from '@/contexts/studioStores';
import { BTN_SECONDARY, CHIP, FOCUS } from '@/components/tape/ui';
import { clockText, roomName, timerLeft, type BreakoutView } from '@/lib/studio/breakouts';

/**
 * The room you are in during breakouts. Reference: Zoom and Google Meet
 * breakout rooms: the room's name and time left at the top, a plain grid of
 * the people in it, your own mic and camera below, and for the host a way
 * back to the main room. Nothing here is recorded or streamed, and it says so.
 * Video tiles stay dark; everything around them is the light tape look.
 */

function Tile({ name, stream, cameraOn, mirrored }: { name: string; stream: MediaStream | null; cameraOn: boolean; mirrored?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = cameraOn ? stream : null;
    return () => { el.srcObject = null; };
  }, [stream, cameraOn]);
  return (
    <div className="relative aspect-video overflow-hidden rounded-[18px] border-2 border-black bg-[#111]" data-testid="breakout-tile">
      {cameraOn && stream
        ? <video ref={ref} autoPlay playsInline muted className={`h-full w-full object-cover ${mirrored ? '-scale-x-100' : ''}`} />
        : <div className="grid h-full w-full place-items-center"><span className="grid h-14 w-14 place-items-center rounded-full bg-[#C7F000] font-tape-display text-[22px] font-semibold text-black">{name.slice(0, 1).toUpperCase()}</span></div>}
      <span className="absolute bottom-2 left-2 max-w-[80%] truncate rounded-full bg-white px-2.5 py-0.5 text-[12px] font-medium text-black">{name}</span>
    </div>
  );
}

function Header({ view, now, onBack, onPanel }: { view: BreakoutView; now: number; onBack?: () => void; onPanel?: () => void }) {
  const left = timerLeft(view, now);
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-[#E3E5E8] px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-semibold uppercase tracking-wide text-[#4A4E55]">Breakout room</p>
        <h2 className="truncate font-tape-display text-[22px] font-semibold leading-tight" data-testid="breakout-room-name">{roomName(view, view.myRoomId)}</h2>
      </div>
      {left !== null && <span className={CHIP} data-testid="breakout-timer">{clockText(left)} left</span>}
      <span className={CHIP}>Not recorded</span>
      {onPanel && <button type="button" onClick={onPanel} className={BTN_SECONDARY}><LayoutGrid size={16} aria-hidden="true" /> Rooms</button>}
      {onBack && <button type="button" onClick={onBack} className={BTN_SECONDARY} data-testid="breakout-back"><ArrowLeft size={16} aria-hidden="true" /> Main room</button>}
    </div>
  );
}

function Controls() {
  const { toggleMic, toggleCamera } = useStudioActions();
  const { isMicOn, isCameraOn } = useStudioState();
  const btn = `grid h-12 w-12 place-items-center rounded-full border-2 border-black ${FOCUS}`;
  return (
    <div className="flex justify-center gap-3 border-t border-[#E3E5E8] py-3">
      <button type="button" onClick={toggleMic} aria-label={isMicOn ? 'Mute' : 'Unmute'} aria-pressed={!isMicOn} className={`${btn} ${isMicOn ? 'bg-white' : 'bg-[#FF3B1F] text-white'}`}>
        {isMicOn ? <Mic size={20} /> : <MicOff size={20} />}
      </button>
      <button type="button" onClick={toggleCamera} aria-label={isCameraOn ? 'Turn camera off' : 'Turn camera on'} aria-pressed={!isCameraOn} className={`${btn} ${isCameraOn ? 'bg-white' : 'bg-[#FF3B1F] text-white'}`}>
        {isCameraOn ? <Video size={20} /> : <VideoOff size={20} />}
      </button>
    </div>
  );
}

export function BreakoutStage({ view, now, myId, onBack, onPanel }: { view: BreakoutView; now: number; myId: string; onBack?: () => void; onPanel?: () => void }) {
  const participants = useParticipants();
  const { localStream, isCameraOn } = useStudioState();
  const others = view.myRoomPeople.filter((id) => id !== myId).map((id) => participants.get(id)).filter((p) => p !== undefined);
  const cols = others.length + 1 <= 1 ? 'grid-cols-1' : others.length + 1 <= 4 ? 'sm:grid-cols-2' : 'sm:grid-cols-3';
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-white font-tape text-black" data-testid="breakout-stage" role="region" aria-label="Breakout room">
      <Header view={view} now={now} onBack={onBack} onPanel={onPanel} />
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className={`mx-auto grid max-w-5xl gap-3 ${cols}`}>
          <Tile name="You" stream={localStream} cameraOn={isCameraOn} mirrored />
          {others.map((p) => <Tile key={p.userId} name={p.userName || 'Guest'} stream={p.stream} cameraOn={p.isCameraOn} />)}
        </div>
        {others.length === 0 && <p className="mt-4 text-center text-[14px] text-[#4A4E55]">Waiting for others to arrive in this room.</p>}
      </div>
      <Controls />
    </div>
  );
}
