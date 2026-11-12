'use client';

import { Play, Pause, Volume2, Repeat } from 'lucide-react';
import { AudioTrack } from './TrackTile';

interface MediaAudioPlayerProps {
  selectedTrack: AudioTrack;
  isPlaying: boolean;
  isLooping: boolean;
  setIsLooping: (v: boolean) => void;
  playMode: 'preview' | 'live';
  currentTime: number;
  duration: number;
  volume: number;
  setVolume: (v: number) => void;
  isHost: boolean;
  onTogglePlayPause: () => void;
  onSeek: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onTogglePlayMode: (mode: 'preview' | 'live') => void;
  formatTime: (seconds: number) => string;
}

export function MediaAudioPlayer({
  selectedTrack,
  isPlaying,
  isLooping,
  setIsLooping,
  playMode,
  currentTime,
  duration,
  volume,
  setVolume,
  isHost,
  onTogglePlayPause,
  onSeek,
  onTogglePlayMode,
  formatTime,
}: MediaAudioPlayerProps) {
  return (
    <div className="border-t border-cue-hair bg-cue-surface p-4 space-y-3">
      {/* Track Info and Controls */}
      <div className="flex items-center justify-between">
        <div className="flex-1 min-w-0">
          <p className="text-cue-text text-sm font-medium truncate">{selectedTrack.name}</p>
          <p className="text-cue-muted text-xs">
            {formatTime(currentTime)} / {formatTime(duration)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onTogglePlayPause}
            className="w-10 h-10 bg-white hover:bg-gray-200 rounded-full flex items-center justify-center transition-colors"
          >
            {isPlaying ? (
              <Pause className="w-5 h-5 text-black" />
            ) : (
              <Play className="w-5 h-5 text-black ml-0.5" />
            )}
          </button>
          <button
            onClick={() => setIsLooping(!isLooping)}
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
              isLooping ? 'bg-cue-lime text-black' : 'bg-cue-hover text-cue-muted hover:text-cue-text'
            }`}
            title={isLooping ? 'Loop enabled' : 'Loop disabled'}
          >
            <Repeat className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="relative w-full group">
        <input
          key={selectedTrack?.id}
          type="range"
          min="0"
          max={duration || 100}
          step="0.1"
          value={currentTime}
          onChange={onSeek}
          disabled={!duration}
          className="w-full h-2 rounded-lg appearance-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-lg [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-110 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:shadow-lg [&::-moz-range-thumb]:transition-transform [&::-moz-range-thumb]:hover:scale-110"
          style={{
            background: duration && !isNaN(duration) && duration > 0
              ? `linear-gradient(to right, #C7F000 0%, #C7F000 ${Math.min(100, (currentTime / duration) * 100)}%, #1E1C1A ${Math.min(100, (currentTime / duration) * 100)}%, #1E1C1A 100%)`
              : '#1E1C1A',
          }}
        />
        {/* Duration tooltip on hover */}
        {duration && !isNaN(duration) && (
          <div className="absolute -top-8 left-0 right-0 text-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
            <span className="text-xs text-cue-muted">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>
        )}
      </div>

      {/* Preview/Live Mode Toggle - Host Only */}
      {isHost && (
        <div className="flex items-center gap-2">
          <button
            onClick={() => onTogglePlayMode('preview')}
            className={`flex-1 py-2 rounded-cue text-sm font-medium transition-colors ${
              playMode === 'preview'
                ? 'bg-cue-lime text-black'
                : 'bg-cue-soft text-cue-muted hover:text-cue-text hover:bg-cue-hover'
            }`}
          >
            Preview
          </button>
          <button
            onClick={() => onTogglePlayMode(playMode === 'live' ? 'preview' : 'live')}
            className={`flex-1 py-2 rounded-cue text-sm font-medium transition-colors ${
              playMode === 'live'
                ? 'bg-cue-danger text-white hover:bg-cue-danger/90'
                : 'bg-cue-soft text-cue-muted hover:text-cue-text hover:bg-cue-hover'
            }`}
          >
            {playMode === 'live' ? '🔴 Stop Live' : 'Go Live'}
          </button>
          <button
            onClick={() => setVolume(volume > 0 ? 0 : 1)}
            className="p-2 bg-cue-soft hover:bg-cue-hover rounded-lg transition-colors"
          >
            <Volume2 className={`w-5 h-5 ${volume === 0 ? 'text-cue-faint' : 'text-white'}`} />
          </button>
        </div>
      )}
    </div>
  );
}
