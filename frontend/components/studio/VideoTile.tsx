'use client';

import { memo, type ReactNode } from 'react';
import { VoiceFxLabel } from '@/components/studio/voice/VoiceFxLabel';
import VideoPlayer from '@/components/studio/VideoPlayer';
import { InviteCard } from '@/components/studio/InviteCard';
import { FloatingEmojiContainer } from '@/components/studio/FloatingEmoji';
import { TileConnectionState, type TileConnection } from '@/components/studio/TileConnectionState';
import { Mic, MicOff, Hand, Monitor, Pin } from 'lucide-react';
import { useAudioLevel } from '@/hooks/useAudioLevel';
import { useSelfMirror } from '@/hooks/useSelfMirror';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';
import { TilePhoto } from '@/components/studio/TilePhoto';
import { SelfTileStatus } from '@/components/studio/VideoServerStatus';

interface VideoTileParticipant {
  id: string;
  name: string;
  stream: MediaStream | null;
  isCameraOn: boolean;
  isMicOn: boolean;
  hasRaisedHand?: boolean;
  connectionState?: string;
  connectionQuality?: string;
  /** The host flipped this person (seat look). */
  flip?: boolean;
  isScreenShareTile?: boolean;
  originalParticipantId?: string;
  /** Their photo for the camera-off tile; initials without one. */
  photo?: string | null;
  /** Remote people only: their user id, for the backstage hover actions. */
  userId?: string;
  /** Where this person's reactions are kept (their socket id); the tile's own id when absent. */
  reactionKey?: string;
  reconnectingSince?: number;
  screenStream?: MediaStream | null;
}

interface VideoTileProps {
  participant: VideoTileParticipant;
  index: number;
  pinnedParticipantId: string | null;
  reactions: Array<{ id: string; emoji: string; timestamp: number }>;
  onTogglePin: (participantId: string) => void;
  onReactionComplete: (participantId: string, reactionId: string) => void;
  /** Extra hover actions (backstage controls) for a remote person's camera tile, shown left of the pin. Keep it stable (useCallback). */
  renderActions?: (userId: string) => ReactNode;
  // For invite-card special case
  inviteCardProps?: {
    sessionId: string;
    onClose: () => void;
  };
}

/**
 * A live-but-degraded link is a different state from a dropped one: it earns a
 * corner badge, not a dimmed tile. Connection state always outranks quality.
 */
function resolveTileConnection(participant: VideoTileParticipant): TileConnection {
  const state = participant.connectionState ?? 'connected';
  if (state === 'connecting' || state === 'reconnecting' || state === 'lost') {
    return state;
  }
  if (participant.connectionQuality === 'poor') return 'weak';
  return 'connected';
}

/** Shallow: the grid rebuilds each tile's object every render, so compare its fields, not the object. */
function sameTile(a: VideoTileParticipant, b: VideoTileParticipant): boolean {
  if (a === b) return true;
  const ka = Object.keys(a) as (keyof VideoTileParticipant)[];
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

function sameProps(a: VideoTileProps, b: VideoTileProps): boolean {
  return sameTile(a.participant, b.participant) && a.index === b.index && a.pinnedParticipantId === b.pinnedParticipantId
    && a.reactions === b.reactions && a.onTogglePin === b.onTogglePin && a.onReactionComplete === b.onReactionComplete
    && a.renderActions === b.renderActions && a.inviteCardProps === b.inviteCardProps;
}

/** One tile, re-rendered only when its own person, reactions or pin change (ParticipantGrid keeps the rest stable). */
export const VideoTile = memo(function VideoTile({
  participant,
  index: _index,
  pinnedParticipantId,
  reactions,
  onTogglePin,
  onReactionComplete,
  inviteCardProps,
  renderActions,
}: VideoTileProps) {
  const [selfMirror] = useSelfMirror();
  const audioOnly = useAudioOnly();
  if (participant.id === 'invite-card' && inviteCardProps) {
    return (
      <InviteCard
        sessionId={inviteCardProps.sessionId}
        onClose={inviteCardProps.onClose}
      />
    );
  }

  const isLocal = participant.id === 'local' || participant.originalParticipantId === 'local';
  const isScreenShareTile = participant.isScreenShareTile === true;
  const displayStream = participant.stream;
  const hasStream = displayStream != null;
  // Only your own view is mirrored (your choice, More > Mirror my view); others
  // show the true picture unless the host flipped that person (seat look).
  const shouldMirror = !isScreenShareTile && (isLocal ? selfMirror : Boolean(participant.flip));
  const actions = participant.userId && !isScreenShareTile && renderActions ? renderActions(participant.userId) : undefined;

  return (
    <div className="group relative w-full h-full bg-[#14161A] overflow-hidden rounded-[20px] flex items-center justify-center">
      {hasStream && (isScreenShareTile || participant.isCameraOn) ? (
        <VideoPlayer
          stream={displayStream}
          mirrored={shouldMirror}
          muted={isLocal}
          className="w-full h-full object-contain"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-[#2B2E33]">
          <div className="min-w-0 max-w-[90%] text-center">
            <VoiceAvatar name={participant.name} photo={participant.photo} stream={participant.isMicOn ? displayStream : null} />
            <p className="truncate font-medium text-white">{participant.name}</p>
            {/* In an audio-only session a camera that is off is the normal case, not something to flag. */}
            {/* Your camera is on but no picture yet: the real stage (connecting, server unreachable, camera starting). */}
            {isLocal && participant.isCameraOn && !hasStream ? <SelfTileStatus /> : !audioOnly && (
              <p className="mt-1 text-sm text-white/70">
                {/* Their camera is on but its picture has not arrived yet (just joined, or reconnecting): not "Camera off". */}
                {participant.isCameraOn && !hasStream ? 'Video is on its way' : 'Camera off'}
              </p>
            )}
          </div>
        </div>
      )}

      <TileConnectionState
        state={resolveTileConnection(participant)}
        name={participant.name}
        isLocal={isLocal}
      />

      {participant.hasRaisedHand && (
        <div className="absolute top-3 left-3 flex items-center gap-2 rounded-full border-2 border-black bg-[#C7F000] px-3 py-1.5 shadow-[0_3px_0_0_#000] animate-pulse" aria-label="Hand raised">
          <Hand className="w-5 h-5 text-black" />
        </div>
      )}

      {actions}

      {/* Audio only: a picture on screen is for the room, not the take. Says so on the picture itself. */}
      {audioOnly && hasStream && (isScreenShareTile || participant.isCameraOn) && (
        <span className="absolute bottom-2 right-2 rounded-full bg-black/75 px-2.5 py-1 text-[12px] font-medium text-white backdrop-blur-sm sm:bottom-3 sm:right-3">Not recorded</span>
      )}

      <button
        onClick={() => onTogglePin(participant.id)}
        aria-label={pinnedParticipantId === participant.id ? 'Unpin' : 'Pin'}
        className={`absolute top-3 right-3 w-10 h-10 rounded-full border-[1.5px] border-black flex items-center justify-center transition-opacity opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-90 ${
          pinnedParticipantId === participant.id
            ? 'bg-[#C7F000]'
            : 'bg-white hover:bg-[#F6F7F8]'
        }`}
        title={pinnedParticipantId === participant.id ? 'Unpin' : 'Pin'}
      >
        <Pin className="w-5 h-5 text-black" />
      </button>

      {/* Name, then the mic in one fixed spot on the right: the live level while on, a plain mic-off line icon
          while muted (Google Meet's name label; owner 2026-12-20: no red badge on the left). Podcasters want
          to "watch levels for you and your guests". docs/redesign/STUDIO_RESEARCH.md */}
      <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-2 rounded-full bg-black/75 py-1 pl-3 pr-3 opacity-100 backdrop-blur-sm transition-opacity sm:bottom-3 sm:left-3">
        {/* A shared screen always names its sharer (StreamYard labels every share), so nobody wonders whose it is. */}
        {isScreenShareTile && <Monitor className="h-3.5 w-3.5 shrink-0 text-white" aria-hidden="true" />}
        <span data-testid="tile-name" className="truncate text-[13px] font-medium text-white sm:text-[14px]">{participant.name}</span>
        {!isScreenShareTile && (participant.isMicOn ? <TileLevel stream={participant.stream} />
          : <MicOff className="h-4 w-4 shrink-0 text-white/80" role="img" aria-label="Muted"><title>Muted</title></MicOff>)}
        {!isScreenShareTile && <VoiceFxLabel userId={participant.userId} local={isLocal} />}
      </div>

      {reactions.length > 0 && (
        <FloatingEmojiContainer
          emojis={reactions}
          onEmojiComplete={(id) => onReactionComplete(participant.reactionKey ?? participant.id, id)}
        />
      )}
    </div>
  );
}, sameProps);

/**
 * The person as a voice: their photo (Zoom and Meet show the profile picture
 * on a camera-off tile) or their initial, with a ring that swells as they speak
 * (Discord's voice channels and Zoom's audio participants put "who is talking"
 * on the avatar itself). Used whenever there is no picture, which is every
 * tile of an audio-only session where cameras are off.
 */
function VoiceAvatar({ name, photo, stream }: { name: string; photo?: string | null; stream: MediaStream | null }) {
  const level = useAudioLevel(stream);
  const ring = level > 0.02 ? Math.min(14, 3 + level * 40) : 0;
  return (
    <div
      data-speaking={ring > 0 || undefined}
      data-testid="tile-avatar"
      className="mx-auto mb-3 flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border-2 border-black bg-[#C7F000] transition-shadow duration-100"
      style={{ boxShadow: ring ? `0 0 0 ${ring}px rgba(199,240,0,0.35)` : 'none' }}
    >
      <TilePhoto src={photo} fallback={<span className="text-3xl font-bold text-black">{name.charAt(0).toUpperCase()}</span>} />
    </div>
  );
}

/**
 * Three bars that follow the person's live level; a mic icon at rest so "on" still reads. Both sit in one fixed
 * 16 px box, so the name label never changes width as the level comes and goes.
 */
function TileLevel({ stream }: { stream: MediaStream | null }) {
  const level = useAudioLevel(stream);
  if (level <= 0) return <Mic className="h-4 w-4 shrink-0 text-[#C7F000]" aria-label="Mic on" />;
  return (
    <span className="flex h-4 w-4 shrink-0 items-end justify-center gap-[3px]" role="img" aria-label="Speaking">
      {[0.55, 1, 0.7].map((w, i) => (
        <span key={i} className="w-[3px] rounded-full bg-[#C7F000] transition-[height] duration-75" style={{ height: `${Math.max(20, Math.min(100, level * w * 160))}%` }} />
      ))}
    </span>
  );
}
