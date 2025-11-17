'use client';

import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { Mic, MicOff, Video, VideoOff, Crown } from 'lucide-react';
import { useSearchParams } from 'next/navigation';

interface ParticipantListProps {
  localUserName?: string;
  localUserId?: string;
  localUserRole?: string;
}

export default function ParticipantList({ localUserName, localUserId, localUserRole }: ParticipantListProps = {}) {
  const {
    participants,
    localStream,
    isMicOn,
    isCameraOn,
    sessionId
  } = useResilientStudio();

  const searchParams = useSearchParams();
  const userNameFromQuery = searchParams?.get('userName');
  const userIdFromQuery = searchParams?.get('userId');

  // Create a combined list: local user + remote participants
  const allParticipants = [];

  // Add local user first if we have session
  if (sessionId) {
    const userName = localUserName || userNameFromQuery || 'You';
    const userId = localUserId || userIdFromQuery || 'local';

    allParticipants.push({
      userId: userId,
      userName: userName,
      role: localUserRole || 'guest', // Use actual role, not hardcoded
      isMicOn: isMicOn,
      isCameraOn: isCameraOn,
      isLocal: true,
    });
  }

  // Add remote participants
  participants.forEach((participant) => {
    allParticipants.push({
      userId: participant.userId,
      userName: participant.userName,
      role: participant.role,
      isMicOn: participant.isMicOn,
      isCameraOn: participant.isCameraOn,
      isLocal: false,
    });
  });

  return (
    <div className="space-y-2">
      {/* Header */}
      <div className="flex items-center justify-between mb-2 px-2">
        <p className="text-gray-400 text-xs font-semibold uppercase tracking-wider">
          In Session ({allParticipants.length})
        </p>
      </div>

      {/* Participant Cards */}
      {allParticipants.map((participant) => (
        <div
          key={participant.userId}
          className="bg-white/5 rounded-xl px-4 py-3 flex items-center gap-3 hover:bg-white/10 transition-all border border-white/10"
        >
          {/* Avatar */}
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center text-white font-bold text-sm shrink-0 shadow-md relative">
            {participant.userName[0].toUpperCase()}
            {participant.role === 'host' && (
              <div className="absolute -top-1 -right-1 w-4 h-4 bg-yellow-500 rounded-full flex items-center justify-center">
                <Crown className="w-2.5 h-2.5 text-white" />
              </div>
            )}
          </div>

          {/* Info */}
          <div className="flex-1 min-w-0">
            <div className="text-white font-medium text-sm truncate flex items-center gap-2">
              {participant.userName}
              {participant.isLocal && <span className="text-gray-400 text-xs">(You)</span>}
            </div>
            <div className="text-gray-400 text-xs capitalize mt-0.5">{participant.role}</div>
          </div>

          {/* Status Indicators */}
          <div className="flex items-center gap-2">
            {/* Camera Status */}
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                participant.isCameraOn ? 'bg-blue-600/80' : 'bg-gray-700/80'
              }`}
            >
              {participant.isCameraOn ? (
                <Video className="w-4 h-4 text-white" />
              ) : (
                <VideoOff className="w-4 h-4 text-gray-400" />
              )}
            </div>

            {/* Mic Status */}
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                participant.isMicOn ? 'bg-green-600/80' : 'bg-gray-700/80'
              }`}
            >
              {participant.isMicOn ? (
                <Mic className="w-4 h-4 text-white" />
              ) : (
                <MicOff className="w-4 h-4 text-gray-400" />
              )}
            </div>
          </div>
        </div>
      ))}

      {/* Empty state */}
      {allParticipants.length === 0 && (
        <div className="text-center py-8 px-4">
          <div className="w-16 h-16 mx-auto mb-3 bg-white/5 rounded-full flex items-center justify-center">
            <Video className="w-8 h-8 text-gray-500" />
          </div>
          <p className="text-gray-400 text-sm">No participants yet</p>
        </div>
      )}
    </div>
  );
}
