'use client';

import { useMemo } from 'react';
import type { Participant } from '@/types/studio';
import VideoTile from './VideoTile';

interface VideoGridProps {
  localStream: MediaStream | null;
  participants: Map<string, Participant>;
  localUserName?: string;
  isLocalCameraOn?: boolean;
  isLocalMicOn?: boolean;
  isHost?: boolean;
  maxSlots?: number;
}

export default function VideoGrid({
  localStream,
  participants,
  localUserName = 'You',
  isLocalCameraOn = true,
  isLocalMicOn = true,
  isHost = false,
  maxSlots = 4,
}: VideoGridProps) {
  const participantArray = useMemo(() => Array.from(participants.values()), [participants]);
  const totalParticipants = participantArray.length + 1; // +1 for local

  // Determine grid layout based on participant count
  const gridClass = useMemo(() => {
    if (totalParticipants === 1) return 'grid-cols-1';
    if (totalParticipants === 2) return 'grid-cols-2';
    if (totalParticipants <= 4) return 'grid-cols-2';
    if (totalParticipants <= 9) return 'grid-cols-3';
    return 'grid-cols-4';
  }, [totalParticipants]);

  const emptySlots = Math.max(0, maxSlots - totalParticipants);

  return (
    <div className={`grid ${gridClass} gap-4 h-full`}>
      {/* Local stream */}
      <VideoTile
        localStream={localStream}
        isLocal
        userName={localUserName}
        isCameraOn={isLocalCameraOn}
        isMicOn={isLocalMicOn}
        isHost={isHost}
        className="min-h-[200px]"
      />

      {/* Remote participants */}
      {participantArray.map((participant) => (
        <VideoTile
          key={participant.socketId}
          participant={participant}
          className="min-h-[200px]"
        />
      ))}

      {/* Empty slots (for host view showing available spaces) */}
      {isHost &&
        Array.from({ length: emptySlots }).map((_, i) => (
          <div
            key={`empty-${i}`}
            className="bg-gray-800 rounded-lg flex items-center justify-center border-2 border-dashed border-gray-600 min-h-[200px]"
          >
            <div className="text-center">
              <div className="text-gray-500 text-4xl mb-2">+</div>
              <div className="text-gray-500">Waiting for participant</div>
            </div>
          </div>
        ))}
    </div>
  );
}
