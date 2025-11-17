'use client';

import React, { useRef, useState, useEffect } from 'react';
import { Play, Pause, Volume2, VolumeX, Maximize, Settings } from 'lucide-react';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

interface MediaPlayerProps {
  trackId: string;
  type: 'video' | 'audio';
  title?: string;
  poster?: string;
  className?: string;
  videoUrl?: string; // Optional direct video URL (bypasses streaming API) - DEPRECATED
  recordingId?: string; // Optional recording ID for video streaming
}

export default function MediaPlayer({
  trackId,
  type,
  title,
  poster,
  className = '',
  videoUrl,
  recordingId,
}: MediaPlayerProps) {
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [buffered, setBuffered] = useState(0);
  const [hasError, setHasError] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [mediaSrc, setMediaSrc] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);

  // Fetch media via streaming API and create blob URL (or use direct videoUrl)
  useEffect(() => {
    // If videoUrl is provided, use it directly (DEPRECATED - use recordingId instead)
    if (videoUrl) {
      console.log('🎬 Using direct video URL:', videoUrl);
      setMediaSrc(`${API_BASE_URL}/${videoUrl}`);
      setIsLoading(false);
      return;
    }

    // Don't fetch if trackId is empty or invalid
    if (!trackId || trackId.trim() === '') {
      setIsLoading(false);
      return;
    }

    let isMounted = true;

    const fetchMedia = async () => {
      try {
        setIsLoading(true);
        setHasError(false);

        // Determine endpoint based on whether it's a recording video or track
        const endpoint = recordingId
          ? `${API_BASE_URL}/api/stream/recording/${recordingId}/video`
          : `${API_BASE_URL}/api/stream/track/${trackId}`;

        console.log('🎬 Fetching media from:', endpoint);

        const response = await fetch(endpoint, {
          method: 'GET',
          credentials: 'include',
        });

        if (!response.ok) {
          console.error('Failed to fetch media:', response.statusText);
          setHasError(true);
          setErrorMessage('Failed to load media');
          setIsLoading(false);
          return;
        }

        const blob = await response.blob();
        console.log('✅ Media blob received:', blob.size, 'bytes');

        if (!isMounted) return;

        const blobUrl = URL.createObjectURL(blob);
        blobUrlRef.current = blobUrl;
        setMediaSrc(blobUrl);
        setIsLoading(false);

        console.log('✅ Blob URL created:', blobUrl);

        if (mediaRef.current) {
          mediaRef.current.load();
        }
      } catch (error) {
        console.error('Error fetching media stream:', error);
        setHasError(true);
        setErrorMessage('Failed to load media');
        setIsLoading(false);
      }
    };

    fetchMedia();

    return () => {
      isMounted = false;
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, [trackId, videoUrl, recordingId]);

  // Format time as MM:SS
  const formatTime = (seconds: number): string => {
    if (isNaN(seconds)) return '00:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // Toggle play/pause
  const togglePlayPause = async () => {
    if (!mediaRef.current) {
      console.error('❌ mediaRef.current is null');
      return;
    }

    console.log('🎮 togglePlayPause called:', {
      isPlaying,
      currentSrc: mediaRef.current.src,
      readyState: mediaRef.current.readyState,
      paused: mediaRef.current.paused,
      volume: mediaRef.current.volume,
      muted: mediaRef.current.muted
    });

    try {
      if (isPlaying) {
        mediaRef.current.pause();
        console.log('⏸️ Paused');
      } else {
        console.log('▶️ Attempting to play...');
        const playPromise = await mediaRef.current.play();
        console.log('✅ Play started successfully', playPromise);
      }
    } catch (error) {
      // Ignore AbortError - happens when play() is interrupted by pause()
      if (error instanceof Error && error.name !== 'AbortError') {
        console.error('❌ Media playback error:', error);
        setHasError(true);
        setErrorMessage(`Playback failed: ${error.message}`);
      }
    }
  };

  // Handle time update
  const handleTimeUpdate = () => {
    if (!mediaRef.current) return;
    setCurrentTime(mediaRef.current.currentTime);

    // Update buffered amount
    if (mediaRef.current.buffered.length > 0) {
      const bufferedEnd = mediaRef.current.buffered.end(mediaRef.current.buffered.length - 1);
      setBuffered((bufferedEnd / duration) * 100);
    }
  };

  // Handle metadata loaded
  const handleLoadedMetadata = () => {
    if (!mediaRef.current) return;
    setDuration(mediaRef.current.duration);
    setHasError(false);
    console.log('✅ Media loaded successfully:', {
      duration: mediaRef.current.duration,
      mediaSrc,
      readyState: mediaRef.current.readyState
    });
  };

  // Handle media errors
  const handleError = (e: React.SyntheticEvent<HTMLVideoElement | HTMLAudioElement, Event>) => {
    console.error('Media error:', e);
    if (mediaRef.current) {
      const error = mediaRef.current.error;
      let message = 'Failed to load media';
      if (error) {
        switch (error.code) {
          case error.MEDIA_ERR_ABORTED:
            message = 'Media loading aborted';
            break;
          case error.MEDIA_ERR_NETWORK:
            message = 'Network error while loading media';
            break;
          case error.MEDIA_ERR_DECODE:
            message = 'Media decoding failed';
            break;
          case error.MEDIA_ERR_SRC_NOT_SUPPORTED:
            message = 'Media format not supported or file not found';
            break;
        }
      }
      setErrorMessage(message);
      setHasError(true);
      console.error('Media error details:', { code: error?.code, message, mediaSrc });
    }
  };

  // Handle progress bar click
  const handleProgressClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!mediaRef.current || !progressRef.current) return;

    const rect = progressRef.current.getBoundingClientRect();
    const percent = (e.clientX - rect.left) / rect.width;
    const newTime = percent * duration;

    mediaRef.current.currentTime = newTime;
    setCurrentTime(newTime);
  };

  // Toggle mute
  const toggleMute = () => {
    if (!mediaRef.current) return;

    mediaRef.current.muted = !isMuted;
    setIsMuted(!isMuted);
  };

  // Handle volume change
  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!mediaRef.current) return;

    const newVolume = parseFloat(e.target.value);
    mediaRef.current.volume = newVolume;
    setVolume(newVolume);
    setIsMuted(newVolume === 0);
  };

  // Toggle fullscreen
  const toggleFullscreen = () => {
    if (!mediaRef.current) return;

    if (!isFullscreen) {
      if (mediaRef.current.requestFullscreen) {
        mediaRef.current.requestFullscreen();
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    }
  };

  // Force load media when mediaSrc changes
  useEffect(() => {
    if (mediaRef.current && mediaSrc) {
      console.log('🎵 MediaPlayer mediaSrc updated:', mediaSrc);
      // Force the browser to load the media metadata
      mediaRef.current.load();
    }
  }, [mediaSrc]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.code === 'ArrowLeft') {
        if (mediaRef.current) {
          mediaRef.current.currentTime = Math.max(0, mediaRef.current.currentTime - 5);
        }
      } else if (e.code === 'ArrowRight') {
        if (mediaRef.current) {
          mediaRef.current.currentTime = Math.min(duration, mediaRef.current.currentTime + 5);
        }
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        if (mediaRef.current) {
          mediaRef.current.volume = Math.min(1, mediaRef.current.volume + 0.1);
          setVolume(mediaRef.current.volume);
        }
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        if (mediaRef.current) {
          mediaRef.current.volume = Math.max(0, mediaRef.current.volume - 0.1);
          setVolume(mediaRef.current.volume);
        }
      } else if (e.code === 'KeyM') {
        toggleMute();
      } else if (e.code === 'KeyF') {
        toggleFullscreen();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isPlaying, duration]);

  // Listen for fullscreen changes
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Hide controls after inactivity (for video)
  useEffect(() => {
    if (type !== 'video') return;

    let timeout: NodeJS.Timeout;
    const resetTimeout = () => {
      setShowControls(true);
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (isPlaying) setShowControls(false);
      }, 3000);
    };

    resetTimeout();
    return () => clearTimeout(timeout);
  }, [isPlaying, type]);

  const progress = (currentTime / duration) * 100 || 0;

  return (
    <div
      className={`relative w-full bg-black rounded-lg overflow-hidden ${className}`}
      onMouseMove={() => type === 'video' && setShowControls(true)}
    >
      {/* Media Element */}
      {type === 'video' ? (
        <video
          ref={mediaRef as React.RefObject<HTMLVideoElement>}
          src={mediaSrc}
          poster={poster}
          className="w-full h-full"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={handleTimeUpdate}
          onLoadedMetadata={handleLoadedMetadata}
          onLoadStart={() => console.log('🔄 Loading media:', mediaSrc)}
          onCanPlay={() => console.log('▶️ Can play:', mediaSrc)}
          onError={handleError}
          onClick={togglePlayPause}
          crossOrigin="anonymous"
          preload="metadata"
        />
      ) : (
        <div className="relative w-full aspect-video bg-gradient-to-br from-gray-900 via-gray-800 to-black flex items-center justify-center">
          <audio
            ref={mediaRef as React.RefObject<HTMLAudioElement>}
            src={mediaSrc}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onTimeUpdate={handleTimeUpdate}
            onLoadedMetadata={handleLoadedMetadata}
            onLoadStart={() => console.log('🔄 Loading audio:', mediaSrc)}
            onCanPlay={() => console.log('▶️ Can play audio:', mediaSrc)}
            onError={handleError}
            crossOrigin="anonymous"
            preload="metadata"
          />

          {/* Audio Visualization or Error */}
          {hasError ? (
            <div className="text-center p-8">
              <div className="text-red-400 mb-2">⚠️ {errorMessage}</div>
              <div className="text-gray-400 text-sm">Track ID: {trackId}</div>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              {Array.from({ length: 50 }).map((_, i) => (
                <div
                  key={i}
                  className="w-1 bg-opus-purple-500 rounded-full transition-all duration-75"
                  style={{
                    height: isPlaying
                      ? `${Math.random() * 60 + 20}px`
                      : '20px',
                    opacity: isPlaying ? 0.8 : 0.3,
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Controls Overlay */}
      <div
        className={`absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent transition-opacity duration-300 ${
          showControls || type === 'audio' ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {/* Progress Bar */}
        <div
          ref={progressRef}
          className="relative h-1 bg-white/20 cursor-pointer group hover:h-2 transition-all"
          onClick={handleProgressClick}
        >
          {/* Buffered */}
          <div
            className="absolute h-full bg-white/30"
            style={{ width: `${buffered}%` }}
          />

          {/* Progress */}
          <div
            className="absolute h-full bg-opus-purple-500 transition-all"
            style={{ width: `${progress}%` }}
          />

          {/* Scrubber */}
          <div
            className="absolute top-1/2 -translate-y-1/2 w-3 h-3 bg-white rounded-full shadow-lg opacity-0 group-hover:opacity-100 transition-opacity"
            style={{ left: `${progress}%`, marginLeft: '-6px' }}
          />
        </div>

        {/* Controls Bar */}
        <div className="flex items-center gap-4 px-4 py-3">
          {/* Play/Pause Button */}
          <button
            onClick={togglePlayPause}
            className="w-10 h-10 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors"
          >
            {isPlaying ? (
              <Pause className="w-5 h-5 text-white" />
            ) : (
              <Play className="w-5 h-5 text-white ml-0.5" />
            )}
          </button>

          {/* Time Display */}
          <div className="flex items-center gap-2 text-white text-sm font-medium">
            <span>{formatTime(currentTime)}</span>
            <span className="text-white/50">/</span>
            <span className="text-white/70">{formatTime(duration)}</span>
          </div>

          {/* Title */}
          {title && (
            <div className="flex-1 text-white font-medium truncate">
              {title}
            </div>
          )}

          {/* Volume Control */}
          <div className="flex items-center gap-2 group">
            <button
              onClick={toggleMute}
              className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="w-4 h-4 text-white" />
              ) : (
                <Volume2 className="w-4 h-4 text-white" />
              )}
            </button>

            <input
              type="range"
              min="0"
              max="1"
              step="0.1"
              value={isMuted ? 0 : volume}
              onChange={handleVolumeChange}
              className="w-0 group-hover:w-20 transition-all opacity-0 group-hover:opacity-100"
              style={{
                accentColor: '#a855f7',
              }}
            />
          </div>

          {/* Settings Button */}
          <button className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors">
            <Settings className="w-4 h-4 text-white" />
          </button>

          {/* Fullscreen Button (Video Only) */}
          {type === 'video' && (
            <button
              onClick={toggleFullscreen}
              className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors"
            >
              <Maximize className="w-4 h-4 text-white" />
            </button>
          )}
        </div>
      </div>

      {/* Center Play Button Overlay (when paused) */}
      {!isPlaying && (
        <div className="absolute inset-0 flex items-center justify-center">
          <button
            onClick={togglePlayPause}
            className="w-20 h-20 flex items-center justify-center rounded-full bg-white/20 hover:bg-white/30 backdrop-blur-sm transition-all transform hover:scale-110"
          >
            <Play className="w-10 h-10 text-white ml-1" />
          </button>
        </div>
      )}
    </div>
  );
}
