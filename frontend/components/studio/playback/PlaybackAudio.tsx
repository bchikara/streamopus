'use client';

import { useEffect, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { FOCUS } from '@/components/tape/ui';
import { useStudioActions, useStudioState } from '@/contexts/studioStores';
import { BOARD_TRACK_NAME, canControlPlayback, hasEnded } from '@/lib/stage/playback';
import { ClipProgress } from './ClipTransport';
import { sendClip, useClip, useServerNow } from './clipApi';
import { useClipPublisher, useClipReceiver } from './useRoomClipAudio';

/**
 * Mounted once in each studio view: the host's browser sends a playing clip's
 * sound to the room, everyone else plays it (useRoomClipAudio.ts). The host
 * and producers also get a small "now playing" pill with the stream's
 * position, so progress stays in sight with the Sounds panel closed
 * (Spotify's mini player, StreamYard's clip bar). Guests get the sound only.
 */
export function PlaybackAudio({ sessionId, role }: { sessionId: string; role: 'host' | 'producer' | 'guest' }) {
  const { getRoom } = useStudioActions();
  const { connectionState } = useStudioState();
  const { media, offset } = useClip(sessionId);
  // Latched on the first connection: LiveKit carries published tracks over its own reconnects.
  const [joined, setJoined] = useState(false);
  useEffect(() => { if (connectionState === 'connected') setJoined(true); }, [connectionState]);
  useClipPublisher({ sessionId, getRoom, media, offset, enabled: joined && role === 'host' });
  useClipReceiver({ getRoom, enabled: joined && role !== 'host' });
  useClipReceiver({ getRoom, enabled: joined && role === 'host', only: BOARD_TRACK_NAME, toMusic: true });
  if (!canControlPlayback(role) || !media?.item) return null;
  return <NowPlaying sessionId={sessionId} />;
}

function NowPlaying({ sessionId }: { sessionId: string }) {
  const { media, offset } = useClip(sessionId);
  const now = useServerNow(offset, Boolean(media?.playing));
  const [busy, setBusy] = useState(false);
  if (!media?.item) return null;
  const running = media.playing && !hasEnded(media, now);
  const toggle = async () => {
    setBusy(true);
    await sendClip(sessionId, { op: running ? 'pause' : 'play' });
    setBusy(false);
  };
  return (
    <div role="status" aria-label="Clip playing into the show" data-testid="clip-now-playing"
      className="pointer-events-auto fixed bottom-24 left-4 z-30 flex max-w-[280px] items-center gap-2 rounded-full border-[1.5px] border-black bg-white py-1 pl-1 pr-3 shadow-[0_3px_0_0_#000]">
      <button type="button" disabled={busy} onClick={() => void toggle()} aria-label={running ? 'Pause the clip' : 'Play the clip'}
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-black bg-[#C7F000] text-black ${FOCUS}`}>
        {running ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
      </button>
      <span className="min-w-0 truncate text-[13px] font-medium text-black" title={media.item.name}>{media.item.name}</span>
      <ClipProgress media={media} now={now} />
    </div>
  );
}
