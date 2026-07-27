'use client';

import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useState, useEffect, useRef } from 'react';
import { Volume2, VolumeX, Mic, MicOff } from 'lucide-react';
import AudioMeter from './AudioMeter';
import { useAudioLevel } from '@/hooks/useAudioLevel';
import { useSearchParams } from 'next/navigation';

interface AudioSource {
  userId: string;
  name: string;
  stream: MediaStream | null;
  isMicOn: boolean;
}

interface AudioMixerPanelProps {
  localUserName?: string;
  localUserId?: string;
  additionalSources?: AudioSource[]; // Additional sources (HDMI, etc.)
  screenShares?: AudioSource[]; // Screen shares
}

interface MixerChannelParticipant {
  userId: string;
  userName: string;
  role: string;
  cameraStream: MediaStream | null;
  isMicOn: boolean;
  isLocal: boolean;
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

  const allParticipants = [];

  if (sessionId) {
    const userName = localUserName || userNameFromQuery || 'You';
    const userId = localUserId || userIdFromQuery || 'local';


    allParticipants.push({
      userId: userId,
      userName: userName,
      role: 'host',
      cameraStream: localStream,
      isMicOn: isMicOn,
      isLocal: true,
    });
  }

  participants.forEach((participant) => {
    allParticipants.push({
      ...participant,
      isLocal: false,
    });
  });

  screenShares.forEach((screenShare) => {
    if (screenShare.isMicOn) {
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

  additionalSources.forEach((source) => {
    if (source.isMicOn) {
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
      {allParticipants.map((participant) => {
        const sourceId = participant.userId.includes('-screen') || participant.userId.includes('-camera')
          ? participant.userId
          : `${participant.userId}-camera`;
        const settings = globalAudioSettings.get(sourceId) || { volume: 100, muted: false };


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

      {allParticipants.length === 0 && (
        <div className="text-center py-8 px-4">
          <div className="w-16 h-16 mx-auto mb-3 bg-white/5 rounded-full flex items-center justify-center">
            <Volume2 className="w-8 h-8 text-cue-faint" />
          </div>
          <p className="text-cue-muted text-sm">No participants yet</p>
        </div>
      )}
    </div>
  );
}

function AudioChannel({
  participant,
  volume,
  muted,
  onVolumeChange,
  onMuteToggle,
}: {
  participant: MixerChannelParticipant;
  volume: number;
  muted: boolean;
  onVolumeChange: (volume: number) => void;
  onMuteToggle: () => void;
}) {
  const [localVolume, setLocalVolume] = useState(volume);
  const debounceTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    setLocalVolume(volume);
  }, [volume]);

  const audioLevel = useAudioLevel(participant.cameraStream, participant.isMicOn && !muted);

  const handleVolumeChange = (newVolume: number) => {
    setLocalVolume(newVolume);
    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current);
    }
    debounceTimeoutRef.current = setTimeout(() => {
      onVolumeChange(newVolume);
    }, 300);
  };

  useEffect(() => {
    return () => {
      if (debounceTimeoutRef.current) {
        clearTimeout(debounceTimeoutRef.current);
      }
    };
  }, []);

  const visualLevel = participant.isMicOn && !muted ? (audioLevel * localVolume) / 100 : 0;

  return (
    <div className="bg-cue-raised rounded-2xl border border-white/[0.08] overflow-hidden hover:border-cue-lime/40 transition-all shadow-lg">
      {/* Header */}
      <div className="px-5 py-4 flex items-center gap-4">
        {/* Avatar - Rounded square like in screenshot */}
        <div className="w-14 h-14 rounded-cue-lg bg-cue-lime flex items-center justify-center text-cue-bg font-bold text-xl shrink-0 shadow-md">
          {participant.userName[0].toUpperCase()}
        </div>

        {/* Name & Role */}
        <div className="flex-1 min-w-0">
          <div className="text-white font-semibold text-base truncate">{participant.userName}</div>
          <div className="text-cue-muted text-sm capitalize mt-0.5">{participant.role}</div>
        </div>

        {/* Mic Status - Circular with green bg like screenshot */}
        <div className={`w-12 h-12 rounded-full flex items-center justify-center ${
          participant.isMicOn ? 'bg-cue-success/90' : 'bg-cue-raised/80'
        } shadow-lg`}>
          {participant.isMicOn ? (
            <Mic className="w-5 h-5 text-white" />
          ) : (
            <MicOff className="w-5 h-5 text-cue-muted" />
          )}
        </div>
      </div>

      {/* Audio Level Meter */}
      <div className="px-5 py-5 bg-black/30">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-cue-muted text-xs font-semibold uppercase tracking-wider">Level</span>
          <span
            className={`text-sm font-bold font-mono ${
              muted || !participant.isMicOn ? 'text-cue-faint' : 'text-cue-lime'
            }`}
          >
            {muted ? 'MUTED' : participant.isMicOn ? `${Math.round(visualLevel)}%` : 'OFF'}
          </span>
        </div>

        {/* Audio bars (threshold visualization) */}
        <AudioMeter
          level={visualLevel}
          inactive={muted || !participant.isMicOn}
        />
      </div>

      {/* Volume Control */}
      <div className="px-5 py-5">
        <div className="flex items-center justify-between mb-4">
          <label className="text-cue-muted text-xs font-semibold uppercase tracking-wider flex items-center gap-2">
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
            className="w-full h-2.5 bg-cue-raised rounded-full appearance-none cursor-pointer
              [&::-webkit-slider-thumb]:appearance-none
              [&::-webkit-slider-thumb]:w-5
              [&::-webkit-slider-thumb]:h-5
              [&::-webkit-slider-thumb]:rounded-full
              [&::-webkit-slider-thumb]:bg-cue-lime
              [&::-webkit-slider-thumb]:cursor-pointer
              [&::-webkit-slider-thumb]:shadow-lg
              [&::-webkit-slider-thumb]:hover:bg-cue-lime
              [&::-webkit-slider-thumb]:transition-all
              [&::-moz-range-thumb]:w-5
              [&::-moz-range-thumb]:h-5
              [&::-moz-range-thumb]:rounded-full
              [&::-moz-range-thumb]:bg-cue-lime
              [&::-moz-range-thumb]:border-0
              [&::-moz-range-thumb]:cursor-pointer
              [&::-moz-range-thumb]:shadow-lg
              [&::-moz-range-thumb]:hover:bg-cue-lime
              disabled:opacity-40 disabled:cursor-not-allowed"
            style={{
              background: `linear-gradient(to right, rgb(168 85 247) 0%, rgb(168 85 247) ${localVolume}%, rgb(55 65 81) ${localVolume}%, rgb(55 65 81) 100%)`
            }}
          />
        </div>

        {/* Scale markers */}
        <div className="flex justify-between mt-2 text-xs text-cue-faint font-mono">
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
                : 'bg-cue-raised/40 text-cue-muted border-2 border-white/[0.08] hover:bg-white/10 hover:border-white/20'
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
