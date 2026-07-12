'use client';

import VideoPlayer from '@/components/studio/VideoPlayer';
import { InviteCard } from '@/components/studio/InviteCard';
import { FloatingEmojiContainer } from '@/components/studio/FloatingEmoji';
import { Mic, MicOff, Hand, Pin } from 'lucide-react';

interface VideoTileParticipant {
  id: string;
  name: string;
  stream: MediaStream | null;
  isCameraOn: boolean;
  isMicOn: boolean;
  hasRaisedHand?: boolean;
  connectionState?: string;
  isScreenShareTile?: boolean;
  originalParticipantId?: string;
}

interface VideoTileProps {
  participant: VideoTileParticipant;
  index: number;
  pinnedParticipantId: string | null;
  reactions: Array<{ id: string; emoji: string; timestamp: number }>;
  onTogglePin: (participantId: string) => void;
  onReactionComplete: (participantId: string, reactionId: string) => void;
  // For invite-card special case
  inviteCardProps?: {
    sessionId: string;
    onClose: () => void;
    selectedRole: 'guest' | 'producer' | 'host';
    onRoleChange: (role: 'guest' | 'producer' | 'host') => void;
    copiedLink: boolean;
    onCopy: () => void;
  };
}

export function VideoTile({
  participant,
  index: _index,
  pinnedParticipantId,
  reactions,
  onTogglePin,
  onReactionComplete,
  inviteCardProps,
}: VideoTileProps) {
  if (participant.id === 'invite-card' && inviteCardProps) {
    return (
      <InviteCard
        sessionId={inviteCardProps.sessionId}
        onClose={inviteCardProps.onClose}
        selectedRole={inviteCardProps.selectedRole}
        onRoleChange={inviteCardProps.onRoleChange}
        copiedLink={inviteCardProps.copiedLink}
        onCopy={inviteCardProps.onCopy}
      />
    );
  }

  const isLocal = participant.id === 'local' || participant.originalParticipantId === 'local';
  const isScreenShareTile = participant.isScreenShareTile === true;
  const displayStream = participant.stream;
  const hasStream = displayStream != null;
  const shouldMirror = !isScreenShareTile;

  return (
    <div className="group relative w-full h-full bg-cue-surface overflow-hidden rounded-cue-xl flex items-center justify-center">
      {hasStream && (isScreenShareTile || participant.isCameraOn) ? (
        <VideoPlayer
          stream={displayStream}
          mirrored={shouldMirror}
          muted={isLocal}
          className="w-full h-full object-contain"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-cue-raised">
          <div className="text-center">
            <div className="w-24 h-24 mx-auto mb-3 bg-cue-lime/15 rounded-full flex items-center justify-center border-2 border-cue-lime/25">
              <span className="text-cue-text text-3xl font-bold">
                {participant.name.charAt(0).toUpperCase()}
              </span>
            </div>
            <p className="text-cue-text font-medium">{participant.name}</p>
            <p className="text-cue-muted text-sm mt-1">
              {isLocal && participant.isCameraOn && !hasStream ? 'No stream - check console (F12)' : 'Camera off'}
            </p>
          </div>
        </div>
      )}

      {participant.connectionState === 'connecting' && (
        <div className="absolute inset-0 bg-cue-bg/95 backdrop-blur-sm flex items-center justify-center z-10 rounded-cue-xl">
          <div className="text-center">
            <div className="w-12 h-12 border-3 border-cue-raised border-t-cue-text rounded-full animate-spin mx-auto mb-3"></div>
            <div className="text-cue-muted text-base font-medium mb-1">Connecting...</div>
            <div className="text-cue-faint text-sm">{participant.name}</div>
          </div>
        </div>
      )}

      {participant.connectionState === 'reconnecting' && (
        <div className="absolute inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-10 rounded-cue-xl">
          <div className="text-center">
            <div className="w-12 h-12 border-4 border-cue-lime border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
            <div className="text-cue-text text-lg font-semibold">Reconnecting...</div>
          </div>
        </div>
      )}

      {participant.hasRaisedHand && (
        <div className="absolute top-3 left-3 px-3 py-1.5 bg-cue-lime backdrop-blur-sm rounded-cue flex items-center gap-2 shadow-lg animate-pulse">
          <Hand className="w-5 h-5 text-cue-bg" />
        </div>
      )}

      <button
        onClick={() => onTogglePin(participant.id)}
        className={`absolute top-3 right-3 w-10 h-10 rounded-full flex items-center justify-center transition-all shadow-lg opacity-0 group-hover:opacity-100 ${
          pinnedParticipantId === participant.id
            ? 'bg-cue-lime hover:bg-cue-lime/90'
            : 'bg-black/60 hover:bg-black/80 backdrop-blur-sm'
        }`}
        title={pinnedParticipantId === participant.id ? 'Unpin' : 'Pin'}
      >
        <Pin className={`w-5 h-5 ${pinnedParticipantId === participant.id ? 'text-cue-bg' : 'text-white'}`} />
      </button>

      <div className={`absolute bottom-3 left-3 px-3 py-1.5 bg-black/60 backdrop-blur-sm rounded-cue flex items-center gap-2 transition-opacity ${
        isScreenShareTile ? 'opacity-0 group-hover:opacity-100' : 'opacity-100'
      }`}>
        <span className="text-white text-sm font-medium">{participant.name}</span>
        {!isScreenShareTile && (
          participant.isMicOn
            ? <Mic className="w-4 h-4 text-cue-success" />
            : <MicOff className="w-4 h-4 text-cue-danger" />
        )}
      </div>

      {reactions.length > 0 && (
        <FloatingEmojiContainer
          emojis={reactions}
          onEmojiComplete={(id) => onReactionComplete(participant.id, id)}
        />
      )}
    </div>
  );
}
