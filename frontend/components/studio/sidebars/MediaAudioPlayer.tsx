'use client';

import { Play, Pause, Volume2, VolumeX, Repeat } from 'lucide-react';
import { AudioTrack } from './TrackTile';
import { SEG_FOCUS } from '@/components/tape/ui';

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
  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const ICON = 'grid h-10 w-10 shrink-0 place-items-center rounded-full border-[1.5px] border-black transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
  return (
    <div className="flex-shrink-0 space-y-3 border-t-[1.5px] border-black bg-white p-4">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onTogglePlayPause} aria-label={isPlaying ? 'Pause' : 'Play'} className={`${ICON} bg-black text-white`}>
          {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium text-black">{selectedTrack.name}</p>
          <p className="text-[12px] tabular-nums text-[#4A4E55]">{formatTime(currentTime)} / {formatTime(duration)}</p>
        </div>
        <button type="button" onClick={() => setIsLooping(!isLooping)} aria-pressed={isLooping} aria-label="Loop" title={isLooping ? 'Loops' : 'Plays once'} className={`${ICON} ${isLooping ? 'bg-[#C7F000]' : 'bg-white hover:bg-[#F6F7F8]'}`}>
          <Repeat className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => setVolume(volume > 0 ? 0 : 1)} aria-pressed={volume === 0} aria-label={volume === 0 ? 'Unmute sound' : 'Mute sound'} className={`${ICON} bg-white hover:bg-[#F6F7F8]`}>
          {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
      </div>
      <input
        key={selectedTrack?.id}
        type="range"
        min="0"
        max={duration || 100}
        step="0.1"
        value={currentTime}
        onChange={onSeek}
        disabled={!duration}
        aria-label="Position"
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-black [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-black"
        style={{ background: `linear-gradient(to right, #000 0%, #000 ${pct}%, rgba(0,0,0,0.1) ${pct}%, rgba(0,0,0,0.1) 100%)` }}
      />
      {isHost && (
        <div role="radiogroup" aria-label="Who hears it" className="grid grid-cols-2 gap-1 rounded-full border-[1.5px] border-black p-1">
          <button type="button" role="radio" aria-checked={playMode === 'preview'} onClick={() => onTogglePlayMode('preview')}
            className={`rounded-full py-1.5 text-[13px] font-semibold transition-colors ${playMode === 'preview' ? 'bg-black text-white' : 'text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black'} ${SEG_FOCUS}`}>
            Only me
          </button>
          <button type="button" role="radio" aria-checked={playMode === 'live'} onClick={() => onTogglePlayMode(playMode === 'live' ? 'preview' : 'live')}
            className={`rounded-full py-1.5 text-[13px] font-semibold transition-colors ${playMode === 'live' ? 'bg-[#FF3B1F] text-black' : 'text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black'} ${SEG_FOCUS}`}>
            {playMode === 'live' ? 'Stop for everyone' : 'Play to everyone'}
          </button>
        </div>
      )}
    </div>
  );
}
