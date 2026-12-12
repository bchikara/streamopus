'use client';

import { memo, useCallback, useMemo, useState } from 'react';
import VideoGrid from '@/components/studio/VideoGrid';
import { VideoTile } from '@/components/studio/VideoTile';
import { HiddenAudioPlayer } from '@/components/studio/HiddenAudioPlayer';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { useMyTilePhoto } from '@/components/studio/TilePhoto';

interface ParticipantTile {
  id: string;
  name: string;
  stream: MediaStream | null;
  isCameraOn: boolean;
  isMicOn: boolean;
  screenStream?: MediaStream | null;
  hasRaisedHand?: boolean;
  connectionState?: string;
  reconnectingSince?: number;
  connectionQuality?: string;
  isScreenShareTile?: boolean;
  originalParticipantId?: string;
  /** Remote people only: their user id, for stage actions. */
  userId?: string;
  /** Where their reactions are kept (socket id). */
  reactionKey?: string;
  /** Photo for the camera-off tile. */
  photo?: string | null;
}

interface ParticipantGridProps {
  participants: Map<string, StudioParticipant>;
  localStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  user: { name?: string | null } | null;
  isHost: boolean;
  isScreenSharing: boolean;
  isCameraOn: boolean;
  isMicOn: boolean;
  hasRaisedHand: boolean;
  showInviteCard: boolean;
  participantReactions: Map<string, Array<{ id: string; emoji: string; timestamp: number }>>;
  onReactionComplete: (participantId: string, reactionId: string) => void;
  onHideInviteCard: () => void;
  // Invite card props
  sessionId: string;
  /** False when you are not on stage (backstage guest, producer): no self tile. */
  showSelf?: boolean;
  /** Extra hover actions on a remote person's camera tile (backstage controls). */
  renderTileActions?: (userId: string) => React.ReactNode;
  /** Per-person seat looks: a flipped person shows mirrored for everyone. */
  looks?: Record<string, { flip?: boolean }>;
}

type Reaction = { id: string; emoji: string; timestamp: number };
const NO_REACTIONS: Reaction[] = [];
const NO_LOOKS: Record<string, { flip?: boolean }> = {};

/**
 * Memoized, and every prop it hands a tile is stable (callbacks, invite card,
 * empty reactions), so VideoTile's own memo skips everyone whose fields did
 * not change: one guest's mute re-renders that guest's tile.
 */
export const ParticipantGrid = memo(function ParticipantGrid({
  participants, localStream, localScreenStream, user, isHost,
  isScreenSharing, isCameraOn, isMicOn, hasRaisedHand, showInviteCard,
  participantReactions, onReactionComplete, onHideInviteCard,
  sessionId, showSelf = true, renderTileActions, looks = NO_LOOKS,
}: ParticipantGridProps) {
  const [pinnedParticipantId, setPinnedParticipantId] = useState<string | null>(null);
  const [carouselPage, setCarouselPage] = useState(0);
  const myPhoto = useMyTilePhoto();

  const hasScreenAudio = (stream: MediaStream | null) => {
    const tracks = stream?.getAudioTracks() || [];
    return tracks.length > 0 && tracks[0]?.enabled !== false;
  };

  const togglePin = useCallback((id: string) => {
    setPinnedParticipantId(prev => prev === id ? null : id);
    setCarouselPage(0);
  }, []);

  const allParticipants: ParticipantTile[] = [
    ...(showSelf ? [{
      id: 'local',
      name: user?.name || 'Host',
      photo: myPhoto,
      stream: localStream,
      isCameraOn,
      isMicOn,
      hasRaisedHand,
      connectionState: (!isCameraOn && !isMicOn) ? 'connected' : (localStream ? 'connected' : 'connecting'),
    }] : []),
    ...(isHost && showInviteCard && participants.size === 0 ? [{
      id: 'invite-card',
      name: 'Invite People',
      stream: null,
      isCameraOn: false,
      isMicOn: false,
      connectionState: 'connected',
    }] : []),
    // The tile's id is the user id, which never changes. It used to be the socket id once known: a person
    // first seen through LiveKit had no socket id yet, so the id (and React key) changed when the socket's
    // join arrived and the tile was rebuilt, name tag and video included (studio leftovers #9, the 390 px
    // producer test's "name tag covered" was a tag caught mid-rebuild with a zero-size box).
    ...Array.from(participants.values()).map((p) => ({
      id: p.userId || p.socketId || 'unknown',
      reactionKey: p.socketId || p.userId,
      userId: p.userId,
      name: p.userName || 'Guest',
      photo: p.photo ?? null,
      stream: p.stream,
      screenStream: null,
      isCameraOn: p.isCameraOn,
      isMicOn: p.isMicOn,
      hasRaisedHand: p.hasRaisedHand || false,
      connectionState: p.connectionState || 'connecting',
      reconnectingSince: p.reconnectingSince,
      connectionQuality: p.connectionQuality,
      flip: Boolean(looks[p.userId]?.flip),
    })),
    // One tile per shared screen: a person sharing two screens gets two (live-multi-screenshare).
    ...Array.from(participants.values())
      .filter((p) => p.isScreenSharing === true)
      .flatMap((p) => [p.screenStream, ...(p.extraScreens ?? [])].filter((s, i) => i === 0 || s).map((screen, i) => ({
        id: `${p.userId || p.socketId}-screen${i ? `-${i + 1}` : ''}`,
        name: `${p.userName || 'Guest'}'s screen${i ? ` ${i + 1}` : ''}`,
        stream: screen,
        screenStream: screen,
        isCameraOn: true,
        isMicOn: hasScreenAudio(screen),
        hasRaisedHand: false,
        connectionState: screen ? 'connected' : 'connecting',
        isScreenShareTile: true,
        originalParticipantId: p.socketId || p.userId,
      })).filter((t) => t.stream || t.id.endsWith('-screen'))),
    ...(isScreenSharing && localScreenStream ? [{
      id: 'local-screen',
      name: 'Your screen',
      stream: localScreenStream,
      screenStream: localScreenStream,
      isCameraOn: true,
      isMicOn: hasScreenAudio(localScreenStream),
      hasRaisedHand: false,
      connectionState: 'connected',
      isScreenShareTile: true,
      originalParticipantId: 'local',
    }] : []),
  ];

  const inviteCardProps = useMemo(() => ({ sessionId, onClose: onHideInviteCard }), [sessionId, onHideInviteCard]);

  const renderTile = (participant: (typeof allParticipants)[number], index: number) => (
    <VideoTile
      participant={participant}
      index={index}
      pinnedParticipantId={pinnedParticipantId}
      reactions={participantReactions.get(participant.reactionKey ?? participant.id) || NO_REACTIONS}
      onTogglePin={togglePin}
      onReactionComplete={onReactionComplete}
      inviteCardProps={participant.id === 'invite-card' ? inviteCardProps : undefined}
      renderActions={renderTileActions}
    />
  );

  const pinnedParticipant = pinnedParticipantId ? allParticipants.find(p => p.id === pinnedParticipantId) : null;
  // The invite card is not a person: with someone pinned it would sit alone on a page of tiny cells.
  const otherParticipants = pinnedParticipant ? allParticipants.filter(p => p.id !== pinnedParticipantId && p.id !== 'invite-card') : allParticipants;

  if (!pinnedParticipant) {
    return <VideoGrid participants={allParticipants} renderVideoTile={renderTile} />;
  }

  const MAX_PER_PAGE = 9;
  const totalPages = 1 + Math.ceil(otherParticipants.length / MAX_PER_PAGE);

  let content;
  if (carouselPage === 0) {
    content = <div className="w-full h-full">{renderTile(pinnedParticipant, 0)}</div>;
  } else {
    const startIndex = (carouselPage - 1) * MAX_PER_PAGE;
    const visible = otherParticipants.slice(startIndex, startIndex + MAX_PER_PAGE);
    content = (
      <div className="grid gap-4 w-full h-full grid-cols-3 grid-rows-3" style={{ gridAutoRows: '1fr' }}>
        {visible.map((p, i) => (
          <div key={p.id} className="w-full h-full min-h-0">{renderTile(p, startIndex + i)}</div>
        ))}
      </div>
    );
  }

  const visibleIds = new Set<string>();
  if (carouselPage === 0) {
    visibleIds.add(pinnedParticipant.id);
  } else {
    const startIndex = (carouselPage - 1) * MAX_PER_PAGE;
    otherParticipants.slice(startIndex, startIndex + MAX_PER_PAGE).forEach(p => visibleIds.add(p.id));
  }
  const nonVisibleRemote = allParticipants.filter(p =>
    !visibleIds.has(p.id) && p.id !== 'local' && !p.id.includes('local-') && p.stream != null
  );

  return (
    <>
      <div className="relative w-full h-full flex items-center gap-4">
        {totalPages > 1 && (
          <button
            aria-label="Previous page" onClick={() => setCarouselPage(prev => Math.max(0, prev - 1))}
            disabled={carouselPage === 0}
            className="flex-shrink-0 w-11 h-11 rounded-full border-[1.5px] border-black bg-white text-black hover:bg-[#F6F7F8] disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}
        <div className="flex-1 h-full">{content}</div>
        {totalPages > 1 && (
          <button
            aria-label="Next page" onClick={() => setCarouselPage(prev => Math.min(totalPages - 1, prev + 1))}
            disabled={carouselPage === totalPages - 1}
            className="flex-shrink-0 w-11 h-11 rounded-full border-[1.5px] border-black bg-white text-black hover:bg-[#F6F7F8] disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>
      {nonVisibleRemote.map(p => (
        <HiddenAudioPlayer key={`audio-${p.id}`} stream={p.stream} />
      ))}
    </>
  );
});
