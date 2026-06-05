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
    <div className="group relative w-full h-full bg-gray-900 overflow-hidden rounded-2xl flex items-center justify-center">
      {hasStream && (isScreenShareTile || participant.isCameraOn) ? (
        <VideoPlayer
          stream={displayStream}
          mirrored={shouldMirror}
          muted={isLocal}
          className="w-full h-full object-contain"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-gray-800 to-gray-900">
          <div className="text-center">
            <div className="w-24 h-24 mx-auto mb-3 bg-opus-purple-600/20 rounded-full flex items-center justify-center border-2 border-opus-purple-600/40">
              <span className="text-white text-3xl font-bold">
                {participant.name.charAt(0).toUpperCase()}
              </span>
            </div>
            <p className="text-white font-medium">{participant.name}</p>
            <p className="text-gray-400 text-sm mt-1">
              {isLocal && participant.isCameraOn && !hasStream ? 'No stream - check console (F12)' : 'Camera off'}
            </p>
          </div>
        </div>
      )}

      {participant.connectionState === 'connecting' && (
        <div className="absolute inset-0 bg-[#0A0A0A]/95 backdrop-blur-sm flex items-center justify-center z-10 rounded-2xl">
          <div className="text-center">
            <div className="w-12 h-12 border-3 border-gray-600 border-t-gray-300 rounded-full animate-spin mx-auto mb-3"></div>
            <div className="text-gray-300 text-base font-medium mb-1">Connecting...</div>
            <div className="text-gray-500 text-sm">{participant.name}</div>
          </div>
        </div>
      )}

      {participant.connectionState === 'reconnecting' && (
        <div className="absolute inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-10 rounded-2xl">
          <div className="text-center">
            <div className="w-12 h-12 border-4 border-opus-purple-500 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
            <div className="text-white text-lg font-semibold">Reconnecting...</div>
          </div>
        </div>
      )}

      {participant.hasRaisedHand && (
        <div className="absolute top-3 left-3 px-3 py-1.5 bg-[#FF6600] backdrop-blur-sm rounded-lg flex items-center gap-2 shadow-lg animate-pulse">
          <Hand className="w-5 h-5 text-white" />
        </div>
      )}

      <button
        onClick={() => onTogglePin(participant.id)}
        className={`absolute top-3 right-3 w-10 h-10 rounded-full flex items-center justify-center transition-all shadow-lg opacity-0 group-hover:opacity-100 ${
          pinnedParticipantId === participant.id
            ? 'bg-opus-purple-600 hover:bg-opus-purple-700'
            : 'bg-black/60 hover:bg-black/80 backdrop-blur-sm'
        }`}
        title={pinnedParticipantId === participant.id ? 'Unpin' : 'Pin'}
      >
        <Pin className="w-5 h-5 text-white" />
      </button>

      <div className={`absolute bottom-3 left-3 px-3 py-1.5 bg-black/60 backdrop-blur-sm rounded-lg flex items-center gap-2 transition-opacity ${
        isScreenShareTile ? 'opacity-0 group-hover:opacity-100' : 'opacity-100'
      }`}>
        <span className="text-white text-sm font-medium">{participant.name}</span>
        {!isScreenShareTile && (
          participant.isMicOn
            ? <Mic className="w-4 h-4 text-green-400" />
            : <MicOff className="w-4 h-4 text-red-400" />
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
