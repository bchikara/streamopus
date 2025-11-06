'use client';

import { useState, useRef, useEffect } from 'react';
import { Music, Upload, Play, Pause, Volume2, X, Grid3x3, List, MoreVertical, Edit2, Trash2, Repeat } from 'lucide-react';
import { PRESET_AUDIO_TRACKS, PresetAudioTrack } from '@/lib/presetAudio';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useSocket } from '@/contexts/SocketContext';

interface AudioTrack {
  id: string;
  name: string;
  filename?: string; // For preset tracks
  blob?: Blob; // For user-uploaded tracks
  url?: string; // Lazy-loaded blob URL
  duration?: number;
  color: string;
  isPreset: boolean;
}

interface MediaSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  isHost: boolean;
}

export default function MediaSidebar({ isOpen, onClose, isHost }: MediaSidebarProps) {
  const { startMediaAudioStream, stopMediaAudioStream } = useResilientStudio();
  const { socket } = useSocket();
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [userTracks, setUserTracks] = useState<AudioTrack[]>([]);
  const [selectedTrack, setSelectedTrack] = useState<AudioTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playMode, setPlayMode] = useState<'preview' | 'live'>('preview');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1.0);
  const [showOptions, setShowOptions] = useState<string | null>(null);
  const [isLooping, setIsLooping] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [loadedTrackUrls, setLoadedTrackUrls] = useState<Map<string, string>>(new Map());

  const audioRef = useRef<HTMLAudioElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const presetColors = [
    '#8B5CF6', '#EC4899', '#06B6D4', '#10B981',
    '#F59E0B', '#EF4444', '#6366F1', '#14B8A6',
    '#F97316', '#84CC16', '#A855F7', '#D946EF'
  ];

  // Convert preset tracks to AudioTrack format
  const presetTracks: AudioTrack[] = PRESET_AUDIO_TRACKS.map(preset => ({
    id: preset.id,
    name: preset.name,
    filename: preset.filename,
    color: preset.color,
    isPreset: true,
  }));

  // Combine preset and user tracks
  const allTracks = [...presetTracks, ...userTracks];

  // Filter tracks based on search
  const filteredTracks = allTracks.filter(track =>
    track.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // Lazy load audio URL for a track
  const loadTrackUrl = async (track: AudioTrack): Promise<string> => {
    // Check if already loaded
    if (loadedTrackUrls.has(track.id)) {
      return loadedTrackUrls.get(track.id)!;
    }

    let url: string;

    if (track.isPreset && track.filename) {
      // For preset tracks, fetch from public folder and create blob URL
      try {
        const response = await fetch(`/audio/${track.filename}`);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        const blob = await response.blob();

        // Verify it's actually audio (be lenient with content-type)
        if (blob.type && !blob.type.startsWith('audio/') && !blob.type.includes('octet-stream')) {
          console.warn(`⚠️ [Media] Unexpected content type: ${blob.type} for ${track.name}`);
        }

        url = URL.createObjectURL(blob);
        console.log(`✅ [Media] Loaded preset audio: ${track.name}`);
      } catch (error) {
        console.error(`❌ [Media] Failed to load preset audio: ${track.name}`, error);
        throw new Error(`Audio file not found: ${track.filename}. Please add the file to /public/audio/`);
      }
    } else if (track.blob) {
      // For user-uploaded tracks, use existing blob
      url = URL.createObjectURL(track.blob);
    } else if (track.url) {
      // Already has a URL
      url = track.url;
    } else {
      throw new Error('Track has no valid source');
    }

    // Cache the URL
    setLoadedTrackUrls(prev => new Map(prev).set(track.id, url));

    // Get duration
    const audio = new Audio(url);
    audio.onloadedmetadata = () => {
      if (track.isPreset) {
        // Update preset track with duration
        const trackIndex = presetTracks.findIndex(t => t.id === track.id);
        if (trackIndex >= 0) {
          presetTracks[trackIndex].duration = audio.duration;
        }
      } else {
        // Update user track with duration
        setUserTracks(prev =>
          prev.map(t => t.id === track.id ? { ...t, duration: audio.duration } : t)
        );
      }
    };

    return url;
  };

  // Handle file upload
  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files) return;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.type.startsWith('audio/')) {
        const blob = new Blob([file], { type: file.type });
        const color = presetColors[Math.floor(Math.random() * presetColors.length)];

        const newTrack: AudioTrack = {
          id: `user-${Date.now()}-${i}`,
          name: file.name.replace(/\.[^/.]+$/, ''),
          blob,
          color,
          isPreset: false,
        };

        setUserTracks(prev => [...prev, newTrack]);
        console.log(`📤 [Media] Uploaded: ${newTrack.name}`);
      }
    }

    // Reset input
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Handle track selection - lazy load on demand
  const handleTrackSelect = async (track: AudioTrack) => {
    // CRITICAL: Prevent track changes while in Live mode
    if (playMode === 'live') {
      console.warn('🚫 [Media] Track selection blocked - must stop streaming first');
      alert('⚠️ Please click "Stop Live" before changing tracks.\n\nThis prevents streaming issues and ensures smooth playback.');
      return;
    }

    try {
      console.log('🎵 [Media] Selecting track:', track.name);

      const wasPlaying = isPlaying;

      setSelectedTrack(track);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0); // Reset duration

      // Lazy load the track URL
      const url = await loadTrackUrl(track);
      console.log('🎵 [Media] Track URL loaded:', url);

      if (audioRef.current) {
        console.log('🎵 [Media] Setting audio source:', url);
        audioRef.current.src = url;
        audioRef.current.load();

        console.log('🎵 [Media] Audio element state after load():', {
          src: audioRef.current.src,
          readyState: audioRef.current.readyState,
          paused: audioRef.current.paused,
          muted: audioRef.current.muted,
          volume: audioRef.current.volume,
        });

        // Flag to prevent fallback from running if metadata loaded successfully
        let metadataLoaded = false;

        // Wait for metadata to load and set duration
        console.log('🎵 [Media] Waiting for metadata...');

        // Add a one-time listener for this specific load
        const handleMetadataLoaded = async () => {
          if (audioRef.current) {
            metadataLoaded = true; // Set flag to prevent fallback
            const dur = audioRef.current.duration;
            console.log('✅ [Media] Metadata loaded - Duration:', dur, 'seconds');
            setDuration(dur);

            // EDGE CASE: If was playing before, auto-play new track
            if (wasPlaying) {
              console.log('🎵 [Media] Auto-playing new track (was playing before)');
              try {
                await audioRef.current.play();
                setIsPlaying(true);
                console.log('✅ [Media] Auto-play successful');
              } catch (error) {
                console.error('❌ [Media] Auto-play failed:', error);
              }
            }
          }
        };

        // Remove any previous listeners
        audioRef.current.removeEventListener('loadedmetadata', handleMetadataLoaded);
        audioRef.current.addEventListener('loadedmetadata', handleMetadataLoaded, { once: true });

        // Fallback: Check duration after a delay (only if metadata didn't load)
        setTimeout(async () => {
          // CRITICAL: Only run fallback if metadata didn't already load
          if (metadataLoaded) {
            console.log('🎵 [Media] Skipping fallback - metadata already loaded');
            return;
          }

          if (audioRef.current && audioRef.current.duration && !isNaN(audioRef.current.duration)) {
            console.log('🎵 [Media] Duration loaded (fallback):', audioRef.current.duration);
            setDuration(audioRef.current.duration);

            // Auto-play if was playing
            if (wasPlaying && audioRef.current.paused) {
              console.log('🎵 [Media] Auto-playing new track (fallback)');
              try {
                await audioRef.current.play();
                setIsPlaying(true);
              } catch (error) {
                console.error('❌ [Media] Auto-play failed (fallback):', error);
              }
            }
          }
        }, 500);
      }
    } catch (error) {
      console.error('❌ [Media] Failed to load track:', error);
      alert(`Failed to load audio: ${track.name}. Make sure the file exists in /public/audio/`);
    }
  };

  // Toggle play/pause
  const togglePlayPause = async () => {
    if (!audioRef.current || !selectedTrack) {
      console.warn('⚠️ [Media] No audio element or track selected');
      return;
    }

    console.log('🎵 [Media] togglePlayPause - current state:', {
      isPlaying,
      paused: audioRef.current.paused,
      src: audioRef.current.src,
      readyState: audioRef.current.readyState,
      duration: audioRef.current.duration,
    });

    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
      console.log('⏸️ [Media] Audio paused');

      // EDGE CASE: Emit pause event in Live mode
      if (playMode === 'live' && socket && isHost) {
        console.log('🎵 [Media] Emitting pause event to participants');
        socket.emit('media:pause', {
          trackId: selectedTrack.id,
          currentTime: audioRef.current.currentTime,
          filename: selectedTrack.filename || selectedTrack.name,
        });
      }
    } else {
      try {
        console.log('▶️ [Media] Attempting to play audio...');
        await audioRef.current.play();
        setIsPlaying(true);
        console.log('✅ [Media] Audio playing successfully');

        // EDGE CASE: Emit play event in Live mode
        if (playMode === 'live' && socket && isHost) {
          console.log('🎵 [Media] Emitting play event to participants');
          socket.emit('media:play', {
            trackId: selectedTrack.id,
            trackName: selectedTrack.name,
            currentTime: audioRef.current.currentTime,
            isLooping,
            filename: selectedTrack.filename || selectedTrack.name,
          });
        }
      } catch (error) {
        console.error('❌ [Media] Failed to play audio:', error);
        alert('Failed to play audio. Please try again or check browser permissions.');
      }
    }
  };

  // Toggle between Preview and Live mode
  const togglePlayMode = async (mode: 'preview' | 'live') => {
    const previousMode = playMode;
    setPlayMode(mode);

    if (!audioRef.current || !selectedTrack) {
      console.warn('⚠️ [Media] No audio element or track available');
      return;
    }

    if (mode === 'live') {
      // Start streaming to all participants using HTMLAudioElement.captureStream()
      // SIMPLER approach that's proven to work with MediaMTX
      console.log('🎵 [Media] Switching to LIVE mode - streaming audio');

      // CRITICAL: Audio MUST be playing before switching to Live mode
      if (audioRef.current.paused) {
        console.error('❌ [Media] Audio is not playing! User must start playback first.');
        alert('⚠️ Please play the audio first, then click "Go Live".\n\n(Browser security prevents auto-playing audio)');
        setPlayMode(previousMode); // Revert mode
        return;
      }

      // Ensure loop is enabled for continuous playback
      console.log('🎵 [Media] Setting loop to:', isLooping);
      audioRef.current.loop = isLooping;

      // Start streaming directly from audio element
      try {
        await startMediaAudioStream(audioRef.current);
        console.log('✅ [Media] Started streaming from audio element (loop:', audioRef.current.loop, ')');
      } catch (error) {
        console.error('❌ [Media] Failed to start media stream:', error);
        setPlayMode(previousMode);
        return;
      }

      // EDGE CASE: Emit current playback state to sync participants
      if (isPlaying && socket && isHost) {
        console.log('🎵 [Media] Syncing playback state: PLAYING at', currentTime);
        socket.emit('media:play', {
          trackId: selectedTrack.id,
          trackName: selectedTrack.name,
          currentTime: audioRef.current.currentTime,
          isLooping,
          filename: selectedTrack.filename || selectedTrack.name,
        });
      } else if (!isPlaying && socket && isHost) {
        console.log('🎵 [Media] Syncing playback state: PAUSED at', currentTime);
        socket.emit('media:pause', {
          trackId: selectedTrack.id,
          currentTime: audioRef.current.currentTime,
          filename: selectedTrack.filename || selectedTrack.name,
        });
      }
    } else if (mode === 'preview') {
      // Stop streaming, only host hears
      console.log('🎵 [Media] Switching to PREVIEW mode - only host hears audio');

      // Stop streaming if was in live mode
      if (previousMode === 'live') {
        stopMediaAudioStream();

        // Emit stop event to participants
        if (socket && isHost) {
          console.log('🎵 [Media] Emitting stop event to participants');
          socket.emit('media:stop');
        }
      }

      // Audio element plays normally
      audioRef.current.muted = false;
    }
  };

  // Audio time update
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const updateTime = () => {
      const newTime = audio.currentTime;
      setCurrentTime(newTime);
    };

    const updateDuration = () => {
      const dur = audio.duration;
      if (!isNaN(dur) && dur > 0) {
        console.log('🎵 [Media] Duration update:', dur);
        setDuration(dur);
      }
    };

    const handleEnded = async () => {
      console.log('🎵 [Media] Track ended. Loop attribute:', audio.loop);

      // When loop is enabled, audio element auto-restarts (we don't need to do anything!)
      // captureStream() continues capturing automatically

      // Only handle the non-loop case
      if (!audio.loop) {
        setIsPlaying(false);
        setCurrentTime(0);

        // Stop streaming when audio ends (no loop)
        if (playMode === 'live' && socket && isHost && selectedTrack) {
          console.log('🎵 [Media] Audio ended - stopping stream');
          stopMediaAudioStream();

          // Emit ended event
          console.log('🎵 [Media] Emitting ended event to participants');
          socket.emit('media:ended', {
            trackId: selectedTrack.id,
            filename: selectedTrack.filename || selectedTrack.name,
          });
        }
      } else {
        // Loop is enabled - just emit loop event to sync participants
        if (playMode === 'live' && socket && isHost && selectedTrack) {
          console.log('🎵 [Media] Audio looped, emitting event to participants');
          socket.emit('media:loop', {
            trackId: selectedTrack.id,
            filename: selectedTrack.filename || selectedTrack.name,
          });
        }
      }
    };

    const handlePlay = () => {
      console.log('🎵 [Media] Audio started playing');
      setIsPlaying(true);
    };

    const handlePause = () => {
      console.log('🎵 [Media] Audio paused');
      setIsPlaying(false);
    };

    audio.addEventListener('timeupdate', updateTime);
    audio.addEventListener('loadedmetadata', updateDuration);
    audio.addEventListener('durationchange', updateDuration);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);

    return () => {
      audio.removeEventListener('timeupdate', updateTime);
      audio.removeEventListener('loadedmetadata', updateDuration);
      audio.removeEventListener('durationchange', updateDuration);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
    };
  }, [isLooping]);

  // Update volume
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
    }
  }, [volume]);

  // Handle seek
  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = parseFloat(e.target.value);
    console.log('🎵 [Media] Seeking to:', newTime, '/', duration);
    setCurrentTime(newTime);
    if (audioRef.current) {
      audioRef.current.currentTime = newTime;
      console.log('🎵 [Media] Audio currentTime set to:', audioRef.current.currentTime);

      // EDGE CASE: Emit seek event in Live mode
      if (playMode === 'live' && socket && isHost && selectedTrack) {
        console.log('🎵 [Media] Emitting seek event to participants');
        socket.emit('media:seek', {
          trackId: selectedTrack.id,
          currentTime: newTime,
          filename: selectedTrack.filename || selectedTrack.name,
        });
      }
    }
  };

  // Delete track (only for user-uploaded)
  const handleDeleteTrack = (trackId: string) => {
    const track = allTracks.find(t => t.id === trackId);
    if (!track || track.isPreset) {
      console.warn('Cannot delete preset tracks');
      return;
    }

    setUserTracks(prev => prev.filter(t => t.id !== trackId));

    // Clean up blob URL
    if (loadedTrackUrls.has(trackId)) {
      URL.revokeObjectURL(loadedTrackUrls.get(trackId)!);
      setLoadedTrackUrls(prev => {
        const newMap = new Map(prev);
        newMap.delete(trackId);
        return newMap;
      });
    }

    if (selectedTrack?.id === trackId) {
      setSelectedTrack(null);
      setIsPlaying(false);
    }
    setShowOptions(null);
  };

  // Rename track (only for user-uploaded)
  const handleRenameTrack = (trackId: string) => {
    const track = allTracks.find(t => t.id === trackId);
    if (!track || track.isPreset) {
      console.warn('Cannot rename preset tracks');
      return;
    }

    const newName = prompt('Enter new name:', track.name);
    if (newName && newName.trim()) {
      setUserTracks(prev =>
        prev.map(t => t.id === trackId ? { ...t, name: newName.trim() } : t)
      );
    }
    setShowOptions(null);
  };

  // Format time helper
  const formatTime = (seconds: number) => {
    if (isNaN(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Cleanup on unmount (NOT when sidebar closes)
  useEffect(() => {
    return () => {
      // Cleanup blob URLs
      loadedTrackUrls.forEach(url => URL.revokeObjectURL(url));
    };
  }, []);

  // IMPORTANT: Do NOT stop stream when sidebar closes
  // Stream continues in background until user switches to Preview mode
  // To stop streaming: User must click "Preview" button

  // Ensure audio element is never muted on mount
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = false;
      audioRef.current.volume = volume;
      console.log('🔊 [Media] Audio element initialized:', {
        muted: audioRef.current.muted,
        volume: audioRef.current.volume,
      });
    }
  }, []);

  return (
    <>
      {/* Audio Element - TEMPORARILY VISIBLE FOR DEBUGGING */}
      {/* IMPORTANT: NOT muted - host should hear audio in both Preview and Live modes */}
      {/* Hidden audio player - plays in background */}
      <audio
        ref={audioRef}
        preload="metadata"
        autoPlay={false}
        muted={false}
        className="hidden"
      />

      {/* Sidebar UI - Only show when open */}
      {!isOpen && null}
      {isOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/30 backdrop-blur-sm z-40 animate-fade-in"
            onClick={onClose}
          />

      {/* Sidebar Panel */}
      <div className="fixed right-0 top-0 h-screen w-[420px] bg-[#1a1d2e]/95 backdrop-blur-xl border-l border-white/10 overflow-y-auto z-50 shadow-2xl animate-slide-in-right flex flex-col">
        {/* Header */}
        <div className="p-4 border-b border-white/10 bg-[#1a1d2e]/95 backdrop-blur-xl">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-white font-semibold text-lg">Media</h3>
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-white transition-colors p-2 hover:bg-white/10 rounded-lg"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <p className="text-gray-400 text-sm">
            Play audio and video files. Files played while recording are saved as a separated tracks.
          </p>
        </div>

        {/* Search and View Toggle */}
        <div className="p-4 space-y-3 border-b border-white/10">
          <div className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white text-sm placeholder-gray-500 focus:outline-none focus:border-opus-purple-500"
            />
            <button
              onClick={() => setViewMode('grid')}
              className={`p-2 rounded-lg transition-colors ${
                viewMode === 'grid' ? 'bg-opus-purple-600 text-white' : 'bg-white/5 text-gray-400 hover:text-white'
              }`}
            >
              <Grid3x3 className="w-5 h-5" />
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`p-2 rounded-lg transition-colors ${
                viewMode === 'list' ? 'bg-opus-purple-600 text-white' : 'bg-white/5 text-gray-400 hover:text-white'
              }`}
            >
              <List className="w-5 h-5" />
            </button>
          </div>

          {/* Upload Button */}
          <button
            onClick={() => playMode !== 'live' && fileInputRef.current?.click()}
            disabled={playMode === 'live'}
            className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg transition-colors font-medium text-sm ${
              playMode === 'live'
                ? 'bg-gray-700 text-gray-500 cursor-not-allowed opacity-50'
                : 'bg-opus-purple-600 hover:bg-opus-purple-700 text-white'
            }`}
            title={playMode === 'live' ? 'Stop streaming to upload media' : 'Upload media'}
          >
            <Upload className="w-4 h-4" />
            Upload media
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            multiple
            onChange={handleFileUpload}
            className="hidden"
          />
        </div>

        {/* Content - Audio List/Grid */}
        <div className="flex-1 overflow-y-auto p-4">
          {/* Live Mode Lock Banner */}
          {playMode === 'live' && (
            <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-lg flex items-start gap-3">
              <svg className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
              <div>
                <p className="text-red-400 text-sm font-medium">Track selection locked</p>
                <p className="text-red-300/80 text-xs mt-1">
                  Click "Stop Live" to change tracks
                </p>
              </div>
            </div>
          )}

          {filteredTracks.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center py-12">
              <Music className="w-16 h-16 text-gray-600 mb-4" />
              <p className="text-gray-400 text-sm">
                {searchQuery ? 'No tracks found' : 'No audio tracks available'}
              </p>
              <p className="text-gray-500 text-xs mt-1">
                {searchQuery ? 'Try a different search' : 'Upload audio files to get started'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Preset Tracks Section */}
              {filteredTracks.some(t => t.isPreset) && (
                <div>
                  <h4 className="text-gray-400 text-xs font-semibold uppercase tracking-wider mb-2 px-1">
                    Preset Audio
                  </h4>
                  <div className={viewMode === 'grid' ? 'grid grid-cols-3 gap-3' : 'space-y-2'}>
                    {filteredTracks.filter(t => t.isPreset).map((track) => (
                      <TrackTile
                        key={track.id}
                        track={track}
                        viewMode={viewMode}
                        isSelected={selectedTrack?.id === track.id}
                        isLocked={playMode === 'live'}
                        onSelect={handleTrackSelect}
                        onShowOptions={(id) => setShowOptions(showOptions === id ? null : id)}
                        showOptions={showOptions === track.id}
                        onRename={handleRenameTrack}
                        onDelete={handleDeleteTrack}
                        formatTime={formatTime}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* User Uploaded Tracks Section */}
              {filteredTracks.some(t => !t.isPreset) && (
                <div>
                  <h4 className="text-gray-400 text-xs font-semibold uppercase tracking-wider mb-2 px-1">
                    Your Uploads
                  </h4>
                  <div className={viewMode === 'grid' ? 'grid grid-cols-3 gap-3' : 'space-y-2'}>
                    {filteredTracks.filter(t => !t.isPreset).map((track) => (
                      <TrackTile
                        key={track.id}
                        track={track}
                        viewMode={viewMode}
                        isSelected={selectedTrack?.id === track.id}
                        isLocked={playMode === 'live'}
                        onSelect={handleTrackSelect}
                        onShowOptions={(id) => setShowOptions(showOptions === id ? null : id)}
                        showOptions={showOptions === track.id}
                        onRename={handleRenameTrack}
                        onDelete={handleDeleteTrack}
                        formatTime={formatTime}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Audio Player - Fixed at Bottom */}
        {selectedTrack && (
          <div className="border-t border-white/10 bg-[#1a1d2e] p-4 space-y-3">
            {/* Track Info and Controls */}
            <div className="flex items-center justify-between">
              <div className="flex-1 min-w-0">
                <p className="text-white text-sm font-medium truncate">{selectedTrack.name}</p>
                <p className="text-gray-400 text-xs">
                  {formatTime(currentTime)} / {formatTime(duration)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={togglePlayPause}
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
                    isLooping ? 'bg-opus-purple-600 text-white' : 'bg-white/10 text-gray-400 hover:text-white'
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
                onChange={handleSeek}
                disabled={!duration}
                className="w-full h-2 rounded-lg appearance-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-lg [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-110 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:shadow-lg [&::-moz-range-thumb]:transition-transform [&::-moz-range-thumb]:hover:scale-110"
                style={{
                  background: duration && !isNaN(duration) && duration > 0
                    ? `linear-gradient(to right, #a855f7 0%, #a855f7 ${Math.min(100, (currentTime / duration) * 100)}%, #374151 ${Math.min(100, (currentTime / duration) * 100)}%, #374151 100%)`
                    : '#374151',
                }}
              />
              {/* Duration tooltip on hover */}
              {duration && !isNaN(duration) && (
                <div className="absolute -top-8 left-0 right-0 text-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                  <span className="text-xs text-gray-400">
                    {formatTime(currentTime)} / {formatTime(duration)}
                  </span>
                </div>
              )}
            </div>

            {/* Preview/Live Mode Toggle - Host Only */}
            {isHost && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => togglePlayMode('preview')}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium transition-colors ${
                    playMode === 'preview'
                      ? 'bg-opus-purple-600 text-white'
                      : 'bg-white/5 text-gray-400 hover:text-white hover:bg-white/10'
                  }`}
                >
                  Preview
                </button>
                <button
                  onClick={() => togglePlayMode(playMode === 'live' ? 'preview' : 'live')}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium transition-colors ${
                    playMode === 'live'
                      ? 'bg-red-600 text-white hover:bg-red-700'
                      : 'bg-white/5 text-gray-400 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {playMode === 'live' ? '🔴 Stop Live' : 'Go Live'}
                </button>
                <button
                  onClick={() => setVolume(volume > 0 ? 0 : 1)}
                  className="p-2 bg-white/5 hover:bg-white/10 rounded-lg transition-colors"
                >
                  <Volume2 className={`w-5 h-5 ${volume === 0 ? 'text-gray-600' : 'text-white'}`} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
        </>
      )}
    </>
  );
}

// Track Tile Component
function TrackTile({
  track,
  viewMode,
  isSelected,
  isLocked,
  onSelect,
  onShowOptions,
  showOptions,
  onRename,
  onDelete,
  formatTime,
}: {
  track: AudioTrack;
  viewMode: 'grid' | 'list';
  isSelected: boolean;
  isLocked: boolean;
  onSelect: (track: AudioTrack) => void;
  onShowOptions: (id: string) => void;
  showOptions: boolean;
  onRename: (id: string) => void;
  onDelete: (id: string) => void;
  formatTime: (seconds: number) => string;
}) {
  return (
    <div className="relative">
      {viewMode === 'grid' ? (
        // Grid View
        <div
          onClick={() => !isLocked && onSelect(track)}
          className={`aspect-square rounded-xl flex items-center justify-center transition-all border-2 relative ${
            isLocked
              ? 'opacity-50 cursor-not-allowed'
              : 'cursor-pointer ' + (isSelected
                  ? 'border-white shadow-lg shadow-white/20'
                  : 'border-transparent hover:scale-105')
          }`}
          style={{ backgroundColor: track.color }}
          title={isLocked ? 'Stop streaming to change tracks' : track.name}
        >
          <p className="text-white text-sm font-medium text-center px-2 break-words">
            {track.name}
          </p>
          {/* Lock indicator */}
          {isLocked && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/40 rounded-xl">
              <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
            </div>
          )}
          {/* Options Button - Only for user tracks */}
          {!track.isPreset && !isLocked && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onShowOptions(track.id);
              }}
              className="absolute top-2 right-2 w-8 h-8 bg-black/30 hover:bg-black/50 rounded-full flex items-center justify-center transition-colors"
            >
              <MoreVertical className="w-4 h-4 text-white" />
            </button>
          )}
        </div>
      ) : (
        // List View
        <div
          onClick={() => !isLocked && onSelect(track)}
          className={`flex items-center gap-3 p-3 rounded-lg transition-all relative ${
            isLocked
              ? 'opacity-50 cursor-not-allowed bg-white/5 border border-transparent'
              : 'cursor-pointer ' + (isSelected
                  ? 'bg-white/10 border border-opus-purple-500'
                  : 'bg-white/5 hover:bg-white/10 border border-transparent')
          }`}
          title={isLocked ? 'Stop streaming to change tracks' : ''}
        >
          <div
            className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 relative"
            style={{ backgroundColor: track.color }}
          >
            {isLocked ? (
              <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
            ) : (
              <Music className="w-5 h-5 text-white" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-white text-sm font-medium truncate">{track.name}</p>
            <p className="text-gray-400 text-xs">
              {isLocked ? 'Locked • Stop streaming to change' : (
                <>
                  {track.isPreset ? 'Preset' : 'Uploaded'}
                  {track.duration ? ` • ${formatTime(track.duration)}` : ''}
                </>
              )}
            </p>
          </div>
          {/* Options Button - Only for user tracks */}
          {!track.isPreset && !isLocked && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onShowOptions(track.id);
              }}
              className="p-2 hover:bg-white/10 rounded-lg transition-colors"
            >
              <MoreVertical className="w-4 h-4 text-gray-400" />
            </button>
          )}
        </div>
      )}

      {/* Options Dropdown - Only for user tracks */}
      {!track.isPreset && showOptions && (
        <div className="absolute right-0 top-full mt-1 bg-gray-900 border border-white/20 rounded-lg shadow-xl z-50 overflow-hidden min-w-[140px]">
          <button
            onClick={() => onRename(track.id)}
            className="w-full flex items-center gap-2 px-3 py-2 hover:bg-white/10 text-white text-sm transition-colors"
          >
            <Edit2 className="w-4 h-4" />
            Rename
          </button>
          <button
            onClick={() => onDelete(track.id)}
            className="w-full flex items-center gap-2 px-3 py-2 hover:bg-red-500/20 text-red-400 text-sm transition-colors"
          >
            <Trash2 className="w-4 h-4" />
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
