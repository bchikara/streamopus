'use client';

import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useState, useEffect, useRef } from 'react';
import { Volume2, VolumeX, Mic, MicOff } from 'lucide-react';
import AudioMeter from './AudioMeter';
import { useAudioLevel } from '@/hooks/useAudioLevel';
import { useSearchParams } from 'next/navigation';

interface AudioMixerPanelProps {
  localUserName?: string;
  localUserId?: string;
  additionalSources?: any[]; // Additional sources (HDMI, etc.)
  screenShares?: any[]; // Screen shares
}

export default function AudioMixerPanel({
  localUserName,
  localUserId,
  additionalSources = [],
  screenShares = []
}: AudioMixerPanelProps = {}) {
  const {
    participants,
    globalAudioSettings,
    updateParticipantVolume,
    toggleParticipantMute,
    localStream,
    isMicOn,
    sessionId
  } = useResilientStudio();

  const searchParams = useSearchParams();
  const userNameFromQuery = searchParams?.get('userName');
  const userIdFromQuery = searchParams?.get('userId');

  // Create a combined list: local user (host) + remote participants + screen shares + additional sources
  const allParticipants = [];

  // Add local user (host/current user) first if we have session
  if (sessionId) {
    const userName = localUserName || userNameFromQuery || 'You';
    const userId = localUserId || userIdFromQuery || 'local';

    console.log('🎛️ [AudioMixerPanel] Local user setup:', {
      localUserId,
      userIdFromQuery,
      finalUserId: userId,
      sessionId,
      WARNING: userId === 'local' ? '⚠️ Using fallback "local" ID - may cause mismatch!' : '✅ Using real userId'
    });

    allParticipants.push({
      userId: userId,
      userName: userName,
      role: 'host',
      cameraStream: localStream,
      isMicOn: isMicOn,
      isLocal: true,
    });
  }

  // Add remote participants
  participants.forEach((participant) => {
    allParticipants.push({
      ...participant,
      isLocal: false,
    });
  });

  // Add screen shares (with audio)
  screenShares.forEach((screenShare) => {
    if (screenShare.isMicOn) { // Only show if has audio
      allParticipants.push({
        userId: screenShare.userId,
        userName: `${screenShare.name} (Screen Audio)`,
        role: 'source',
        cameraStream: screenShare.stream,
        isMicOn: screenShare.isMicOn,
        isLocal: false,
      });
    }
  });

  // Add additional sources (HDMI, external devices) with audio
  additionalSources.forEach((source) => {
    if (source.isMicOn) { // Only show if has audio
      allParticipants.push({
        userId: source.userId,
        userName: `${source.name} (Audio)`,
        role: 'source',
        cameraStream: source.stream,
        isMicOn: source.isMicOn,
        isLocal: false,
      });
    }
  });

  return (
    <div className="space-y-3">
      {/* Participant Audio Cards */}
      {allParticipants.map((participant) => {
        // ✅ FIX: Construct sourceId correctly - don't append -camera if userId already has -screen
        // Settings are stored as 'userId-camera' or 'userId-screen'
        const sourceId = participant.userId.includes('-screen') || participant.userId.includes('-camera')
          ? participant.userId // Already has suffix (e.g., 'userId-screen')
          : `${participant.userId}-camera`; // Add -camera suffix for regular participants
        const settings = globalAudioSettings.get(sourceId) || { volume: 100, muted: false };

        console.log('🎛️ [AudioMixerPanel] Participant settings:', {
          userId: participant.userId,
          sourceId,
          hasExistingSuffix: participant.userId.includes('-screen') || participant.userId.includes('-camera'),
          settings,
          foundInMap: globalAudioSettings.has(sourceId),
          allKeys: Array.from(globalAudioSettings.keys()),
        });

        return (
          <AudioChannel
            key={participant.userId}
            participant={participant}
            volume={settings.volume}
            muted={settings.muted}
            onVolumeChange={(volume) => updateParticipantVolume(participant.userId, volume)}
            onMuteToggle={() => toggleParticipantMute(participant.userId)}
          />
        );
      })}

      {/* Empty state */}
      {allParticipants.length === 0 && (
        <div className="text-center py-8 px-4">
          <div className="w-16 h-16 mx-auto mb-3 bg-white/5 rounded-full flex items-center justify-center">
            <Volume2 className="w-8 h-8 text-gray-500" />
          </div>
          <p className="text-gray-400 text-sm">No participants yet</p>
        </div>
      )}
    </div>
  );
}

// Individual channel component - Card style like before
function AudioChannel({
  participant,
  volume,
  muted,
  onVolumeChange,
  onMuteToggle,
}: {
  participant: any;
  volume: number;
  muted: boolean;
  onVolumeChange: (volume: number) => void;
  onMuteToggle: () => void;
}) {
  const [localVolume, setLocalVolume] = useState(volume);
  const debounceTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Sync with global volume changes
  useEffect(() => {
    setLocalVolume(volume);
  }, [volume]);

  // Get audio level from participant stream
  const audioLevel = useAudioLevel(participant.cameraStream, participant.isMicOn && !muted);

  // Debounced volume update with proper cleanup
  const handleVolumeChange = (newVolume: number) => {
    setLocalVolume(newVolume);

    // Clear previous timeout
    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current);
    }

    // Set new timeout - increased to 300ms to reduce spam
    debounceTimeoutRef.current = setTimeout(() => {
      // Broadcast volume change to all participants (including for local user)
      onVolumeChange(newVolume);
    }, 300);
  };

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (debounceTimeoutRef.current) {
        clearTimeout(debounceTimeoutRef.current);
      }
    };
  }, []);

  // Calculate visual audio level based on volume setting
  const visualLevel = participant.isMicOn && !muted ? (audioLevel * localVolume) / 100 : 0;

  return (
    <div className="bg-[#2a2d3a] rounded-2xl border border-gray-700/50 overflow-hidden hover:border-purple-500/50 transition-all shadow-lg">
      {/* Header */}
      <div className="px-5 py-4 flex items-center gap-4">
        {/* Avatar - Rounded square like in screenshot */}
        <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center text-white font-bold text-xl shrink-0 shadow-md">
          {participant.userName[0].toUpperCase()}
        </div>

        {/* Name & Role */}
        <div className="flex-1 min-w-0">
          <div className="text-white font-semibold text-base truncate">{participant.userName}</div>
          <div className="text-gray-400 text-sm capitalize mt-0.5">{participant.role}</div>
        </div>

        {/* Mic Status - Circular with green bg like screenshot */}
        <div className={`w-12 h-12 rounded-full flex items-center justify-center ${
          participant.isMicOn ? 'bg-green-600/90' : 'bg-gray-700/80'
        } shadow-lg`}>
          {participant.isMicOn ? (
            <Mic className="w-5 h-5 text-white" />
          ) : (
            <MicOff className="w-5 h-5 text-gray-400" />
          )}
        </div>
      </div>

      {/* Audio Level Meter */}
      <div className="px-5 py-5 bg-black/30">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-gray-400 text-xs font-semibold uppercase tracking-wider">Level</span>
          <span className="text-green-400 text-sm font-bold font-mono">
            {muted ? 'MUTED' : participant.isMicOn ? `${Math.round(visualLevel)}%` : 'OFF'}
          </span>
        </div>

        {/* Audio bars (threshold visualization) */}
        <AudioMeter
          level={visualLevel}
        />
      </div>

      {/* Volume Control */}
      <div className="px-5 py-5">
        <div className="flex items-center justify-between mb-4">
          <label className="text-gray-400 text-xs font-semibold uppercase tracking-wider flex items-center gap-2">
            <Volume2 className="w-4 h-4" />
            Volume
          </label>
          <span className="text-white text-base font-bold font-mono">{localVolume}%</span>
        </div>

        {/* Volume slider */}
        <div className="relative">
          <input
            type="range"
            min="0"
            max="100"
            value={localVolume}
            onChange={(e) => handleVolumeChange(Number(e.target.value))}
            disabled={muted}
            className="w-full h-2.5 bg-gray-700 rounded-full appearance-none cursor-pointer
              [&::-webkit-slider-thumb]:appearance-none
              [&::-webkit-slider-thumb]:w-5
              [&::-webkit-slider-thumb]:h-5
              [&::-webkit-slider-thumb]:rounded-full
              [&::-webkit-slider-thumb]:bg-purple-500
              [&::-webkit-slider-thumb]:cursor-pointer
              [&::-webkit-slider-thumb]:shadow-lg
              [&::-webkit-slider-thumb]:hover:bg-purple-400
              [&::-webkit-slider-thumb]:transition-all
              [&::-moz-range-thumb]:w-5
              [&::-moz-range-thumb]:h-5
              [&::-moz-range-thumb]:rounded-full
              [&::-moz-range-thumb]:bg-purple-500
              [&::-moz-range-thumb]:border-0
              [&::-moz-range-thumb]:cursor-pointer
              [&::-moz-range-thumb]:shadow-lg
              [&::-moz-range-thumb]:hover:bg-purple-400
              disabled:opacity-40 disabled:cursor-not-allowed"
            style={{
              background: `linear-gradient(to right, rgb(168 85 247) 0%, rgb(168 85 247) ${localVolume}%, rgb(55 65 81) ${localVolume}%, rgb(55 65 81) 100%)`
            }}
          />
        </div>

        {/* Scale markers */}
        <div className="flex justify-between mt-2 text-xs text-gray-500 font-mono">
          <span>0</span>
          <span>50</span>
          <span>100</span>
        </div>
      </div>

      {/* Mute Button */}
      <div className="px-5 pb-5">
        <button
          onClick={onMuteToggle}
          className={`
            w-full py-3.5 rounded-xl font-bold text-sm transition-all flex items-center justify-center gap-2.5 uppercase tracking-wider
            ${
              muted
                ? 'bg-red-500/25 text-red-400 border-2 border-red-500/50 hover:bg-red-500/35 shadow-lg shadow-red-500/20'
                : 'bg-gray-700/40 text-gray-300 border-2 border-gray-600/50 hover:bg-gray-600/50 hover:border-gray-500/50'
            }
          `}
        >
          {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
          {muted ? 'Unmute' : 'Mute'}
        </button>
      </div>
    </div>
  );
}
