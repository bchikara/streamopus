'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

import React, { useRef, useState, useEffect } from 'react';

// Auth header for stream/GraphQL fetches: prefer localStorage 'token', fall
// back to the accessToken cookie. Without this, cross-origin requests that rely
// only on the cookie 401 (the /api/stream/track route is protected) and media
// won't play.
function authHeader(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  let token = localStorage.getItem('token');
  if (!token) {
    const c = document.cookie.split(';').find((x) => x.trim().startsWith('accessToken='));
    token = c ? c.split('=')[1]?.trim() || null : null;
  }
  return token ? { Authorization: `Bearer ${token}` } : {};
}
import { Play, Settings, X, Check } from 'lucide-react';
import SimpleAudioWaveform from '@/components/audio/SimpleAudioWaveform';
import StaticWaveform from '@/components/audio/StaticWaveform';


interface AudioTrack {
  id: string;
  name: string;
  language?: string;
  url: string;
  waveformData?: number[];
}

interface RecordingTrack {
  id: string;
  name: string;
  type?: string;
  status?: string;
  targetLanguage?: string;
  voiceId?: string;
  waveformData?: number[];
}

interface MinimalMediaPlayerProps {
  trackId: string;
  type?: 'video' | 'audio';
  className?: string;
  height?: string;
  onTimeUpdate?: (currentTime: number) => void;
  onSeekRequest?: (seekTo: (time: number) => void) => void;
  recordingId?: string;
  autoPlay?: boolean;
}

export default function MinimalMediaPlayer({
  trackId,
  type = 'audio',
  autoPlay = false,
  className = '',
  height = 'h-48',
  onTimeUpdate,
  onSeekRequest,
  recordingId,
}: MinimalMediaPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());
  const audioBlobUrls = useRef<Map<string, string>>(new Map()); // Store blob URLs to prevent revocation
  const progressRef = useRef<HTMLDivElement | null>(null);
  const videoBlobUrlRef = useRef<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [videoSrc, setVideoSrc] = useState<string>('');
  // Natural aspect ratio of the loaded video (width/height). Drives the player
  // box so portrait/vertical videos aren't crammed into a landscape frame.
  const [videoAspect, setVideoAspect] = useState<number | null>(null);
  const [audioSrc, setAudioSrc] = useState<string>('');
  const [audioReady, setAudioReady] = useState(false);
  const audioBlobUrlRef = useRef<string | null>(null);

  // Settings menu state
  const [showSettings, setShowSettings] = useState(false);
  const [isHovering, setIsHovering] = useState(false);
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([]);
  const [selectedAudioTrackId, setSelectedAudioTrackId] = useState<string | null>(null);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [loadedTracks, setLoadedTracks] = useState<Set<string>>(new Set());
  const [loadingTracks, setLoadingTracks] = useState<Set<string>>(new Set());
  const [failedTracks, setFailedTracks] = useState<Set<string>>(new Set());
  const [primaryWaveformData, setPrimaryWaveformData] = useState<number[] | undefined>(undefined);

  const playbackSpeeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

  // Real first-frame poster for the recording — shown over the video box until
  // playback starts, so the pre-ready state is the actual frame (calm, on-brand)
  // instead of a dead black rectangle or a fake shimmer. Endpoint is unauthed
  // (served as a plain <img>). Hidden once the user starts playing.
  const posterUrl = recordingId ? `${API_BASE_URL}/api/stream/thumbnail/${recordingId}` : '';
  const [posterFailed, setPosterFailed] = useState(false);
  const showPoster = type === 'video' && !!posterUrl && !posterFailed && !isPlaying;

  const formatTime = (seconds: number): string => {
    if (isNaN(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Get active audio element
  const getActiveAudioElement = () => {
    if (!selectedAudioTrackId) return null;
    return audioRefs.current.get(selectedAudioTrackId);
  };

  // Toggle play/pause
  const togglePlayPause = async () => {
    if (!isLoaded) return;

    try {
      if (type === 'video' && videoRef.current) {
        const activeAudio = getActiveAudioElement();

        if (isPlaying) {
          videoRef.current.pause();
          if (activeAudio) activeAudio.pause();
        } else {
          await videoRef.current.play();
          if (activeAudio) {
            activeAudio.currentTime = videoRef.current.currentTime;
            await activeAudio.play();
          }
        }
      } else if (type === 'audio' && audioRef.current) {
        if (isPlaying) {
          audioRef.current.pause();
        } else {
          await audioRef.current.play();
        }
      }
    } catch (error) {
      logger.error('Playback error:', error);
    }
  };

  // Handle video click to play/pause
  const handleVideoClick = (e: React.MouseEvent) => {
    // Don't toggle if clicking on settings button or menu
    if ((e.target as HTMLElement).closest('button, [role="menu"]')) {
      return;
    }
    togglePlayPause();
  };

  // Handle time update
  const handleTimeUpdate = () => {
    const mediaElement = type === 'video' ? videoRef.current : audioRef.current;
    if (!mediaElement) return;

    const time = mediaElement.currentTime;
    setCurrentTime(time);
    onTimeUpdate?.(time);

    // Sync audio with video (for video type only)
    if (type === 'video') {
      const activeAudio = getActiveAudioElement();
      if (activeAudio && selectedAudioTrackId) {
        const timeDiff = Math.abs(activeAudio.currentTime - time);
        if (timeDiff > 0.3) {
          activeAudio.currentTime = time;
        }
      }
    }
  };

  // Seek to specific time
  const seekTo = (time: number) => {
    if (type === 'video' && videoRef.current) {
      videoRef.current.currentTime = time;
      const activeAudio = getActiveAudioElement();
      if (activeAudio) activeAudio.currentTime = time;
    } else if (type === 'audio' && audioRef.current) {
      audioRef.current.currentTime = time;
    }
    setCurrentTime(time);
  };

  useEffect(() => {
    onSeekRequest?.(seekTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seekTo is recreated each render; only re-register when the consumer's callback changes
  }, [onSeekRequest]);

  const handleLoadedMetadata = () => {
    const mediaElement = type === 'video' ? videoRef.current : audioRef.current;
    if (!mediaElement) return;
    setDuration(mediaElement.duration);
    if (type === 'video' && videoRef.current?.videoWidth && videoRef.current?.videoHeight) {
      setVideoAspect(videoRef.current.videoWidth / videoRef.current.videoHeight);
    }
  };

  const handleCanPlay = () => {
    setIsLoaded(true);
    setIsLoading(false);
  };

  // Auto-start playback once the media is ready when the parent requested it
  // (e.g. the user clicked a track's Play button). One-shot per mount.
  const autoPlayedRef = useRef(false);
  useEffect(() => {
    if (autoPlay && isLoaded && !isPlaying && !autoPlayedRef.current) {
      autoPlayedRef.current = true;
      const el = type === 'video' ? videoRef.current : audioRef.current;
      el?.play().catch((e) => logger.error('Autoplay blocked/failed:', e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay, isLoaded]);

  const handleProgressClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!progressRef.current) return;

    const rect = progressRef.current.getBoundingClientRect();
    const percent = (e.clientX - rect.left) / rect.width;
    const newTime = percent * duration;

    seekTo(newTime);
  };

  // Change playback speed
  const changePlaybackSpeed = (speed: number) => {
    setPlaybackSpeed(speed);
    if (videoRef.current) videoRef.current.playbackRate = speed;

    // Update all audio elements
    audioRefs.current.forEach(audio => {
      audio.playbackRate = speed;
    });
  };

  // Change audio track
  const changeAudioTrack = (trackId: string) => {

    const wasPlaying = isPlaying;
    const currentTimeVal = currentTime;

    // Pause current audio track
    const currentAudio = getActiveAudioElement();
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.volume = 0;
    }

    // Switch to new track
    setSelectedAudioTrackId(trackId);

    // Get new audio element
    const newAudio = audioRefs.current.get(trackId);
    if (newAudio) {
      newAudio.currentTime = currentTimeVal;
      newAudio.playbackRate = playbackSpeed;
      newAudio.volume = 1;

      if (wasPlaying) {
        newAudio.play().catch(e => logger.error('Audio play failed:', e));
      }
    } else {
      logger.error('❌ Audio element not found for track:', trackId);
    }
  };

  // Fetch available audio tracks
  useEffect(() => {
    if (!recordingId) return;

    const fetchAudioTracks = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/graphql`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...authHeader() },
          body: JSON.stringify({
            query: `
              query GetRecording($id: ID!) {
                recording(id: $id) {
                  tracks {
                    id
                    name
                    type
                    status
                    targetLanguage
                    voiceId
                    waveformData
                  }
                }
              }
            `,
            variables: { id: recordingId },
          }),
        });

        const data = await response.json();
        const tracks = data?.data?.recording?.tracks || [];

        // Filter ONLY translation tracks (must have targetLanguage field)
        // This excludes the original audio extracted from video
        const availableAudioTracks: AudioTrack[] = tracks
          .filter((t: RecordingTrack) =>
            t.type === 'audio' &&
            t.targetLanguage && // MUST be a translation track
            (t.status === 'ready' || !t.status) // Ready or no status (backwards compatibility)
          )
          .map((t: RecordingTrack) => ({
            id: t.id,
            name: t.name,
            url: '',
            waveformData: t.waveformData,
          }));

        setAudioTracks(availableAudioTracks);
      } catch (error) {
        logger.error('Error fetching audio tracks:', error);
      }
    };

    fetchAudioTracks();
  }, [recordingId]);

  // Load audio track data
  const loadAudioTrack = async (track: AudioTrack) => {
    if (loadedTracks.has(track.id) || loadingTracks.has(track.id) || failedTracks.has(track.id)) {
      return;
    }

    setLoadingTracks(prev => new Set(prev).add(track.id));

    try {
      const fetchUrl = `${API_BASE_URL}/api/stream/track/${track.id}`;

      const response = await fetch(fetchUrl, {
        method: 'GET',
        credentials: 'include',
        headers: authHeader(),
      });

      if (!response.ok) {
        logger.error(`❌ Failed to fetch audio track: ${track.id} Status: ${response.status}`);
        const errorText = await response.text();
        logger.error(`   Error response: ${errorText}`);
        setLoadingTracks(prev => {
          const newSet = new Set(prev);
          newSet.delete(track.id);
          return newSet;
        });
        setFailedTracks(prev => new Set(prev).add(track.id));
        return;
      }

      const blob = await response.blob();

      // Check if blob is valid
      if (blob.size === 0) {
        logger.error('❌ Empty blob received for track:', track.id);
        setLoadingTracks(prev => {
          const newSet = new Set(prev);
          newSet.delete(track.id);
          return newSet;
        });
        setFailedTracks(prev => new Set(prev).add(track.id));
        return;
      }

      const blobUrl = URL.createObjectURL(blob);


      // Create and store audio element
      const audio = new Audio();
      audio.src = blobUrl;
      audio.preload = 'metadata'; // Load metadata only, not full audio
      audio.volume = 0; // Start muted
      audio.playbackRate = playbackSpeed;
      // Note: crossOrigin not needed for blob URLs

      // Wait for audio to be ready
      audio.onloadeddata = () => {
        setLoadingTracks(prev => {
          const newSet = new Set(prev);
          newSet.delete(track.id);
          return newSet;
        });
        setLoadedTracks(prev => new Set(prev).add(track.id));
      };

      audio.onerror = (e) => {
        logger.error('❌ Audio element error:', track.name);
        logger.error('   Track ID:', track.id);
        logger.error('   Audio src:', audio.src);
        logger.error('   Error event:', e);
        logger.error('   Error code:', audio.error?.code);
        logger.error('   Error message:', audio.error?.message);
        setLoadingTracks(prev => {
          const newSet = new Set(prev);
          newSet.delete(track.id);
          return newSet;
        });
        setFailedTracks(prev => new Set(prev).add(track.id));
      };

      audioRefs.current.set(track.id, audio);
      audioBlobUrls.current.set(track.id, blobUrl); // Store blob URL
    } catch (error) {
      logger.error(`❌ Error loading audio track: ${track.name}`, error);
      setLoadingTracks(prev => {
        const newSet = new Set(prev);
        newSet.delete(track.id);
        return newSet;
      });
      setFailedTracks(prev => new Set(prev).add(track.id));
    }
  };

  // Load all READY audio tracks when they become available
  // Don't try to load tracks that are still processing/queued
  useEffect(() => {
    audioTracks.forEach(track => {
      // Only load tracks that are ready (have a URL)
      // Processing/queued tracks don't have URLs yet
      loadAudioTrack(track);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadAudioTrack reads loading/loaded/failed Sets; including it would re-run on every load state change and loop
  }, [audioTracks]);

  // Fetch track metadata (including waveformData) for primary track
  useEffect(() => {
    if (!trackId || !recordingId) return;

    const fetchTrackMetadata = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/graphql`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...authHeader() },
          body: JSON.stringify({
            query: `
              query GetRecording($id: ID!) {
                recording(id: $id) {
                  tracks {
                    id
                    waveformData
                  }
                }
              }
            `,
            variables: { id: recordingId },
          }),
        });

        const data = await response.json();
        const tracks = data?.data?.recording?.tracks || [];
        const track = tracks.find((t: RecordingTrack) => t.id === trackId);

        if (track?.waveformData) {
          setPrimaryWaveformData(track.waveformData);
        }
      } catch (error) {
        logger.error('Error fetching track metadata:', error);
      }
    };

    fetchTrackMetadata();
  }, [trackId, recordingId]);

  // Fetch media (video or audio)
  useEffect(() => {
    if (!trackId || trackId.trim() === '') {
      setIsLoading(false);
      setIsLoaded(false);
      return;
    }

    let isMounted = true;

    const fetchMedia = async () => {
      try {
        setIsLoading(true);
        setIsLoaded(false);

        const response = await fetch(`${API_BASE_URL}/api/stream/track/${trackId}`, {
          method: 'GET',
          credentials: 'include',
          headers: authHeader(),
        });

        if (!response.ok) {
          logger.error(`Failed to fetch ${type}:`, response.statusText);
          setIsLoading(false);
          return;
        }

        const blob = await response.blob();

        if (!isMounted) return;

        const blobUrl = URL.createObjectURL(blob);

        if (type === 'video') {
          videoBlobUrlRef.current = blobUrl;
          setVideoSrc(blobUrl);

          setTimeout(() => {
            if (videoRef.current) {
              videoRef.current.load();
            }
          }, 100);
        } else if (type === 'audio') {
          audioBlobUrlRef.current = blobUrl;
          setAudioSrc(blobUrl);

          setTimeout(() => {
            if (audioRef.current) {
              audioRef.current.load();
            }
          }, 100);
        }
      } catch (error) {
        logger.error(`Error fetching ${type} stream:`, error);
        setIsLoading(false);
      }
    };

    fetchMedia();

    return () => {
      isMounted = false;
      if (type === 'video' && videoBlobUrlRef.current) {
        URL.revokeObjectURL(videoBlobUrlRef.current);
        videoBlobUrlRef.current = null;
      } else if (type === 'audio' && audioBlobUrlRef.current) {
        URL.revokeObjectURL(audioBlobUrlRef.current);
        audioBlobUrlRef.current = null;
      }
    };
  }, [trackId, type]);

  // Cleanup audio blobs on unmount
  useEffect(() => {
    const audioElements = audioRefs.current;
    const blobUrls = audioBlobUrls.current;
    return () => {
      audioElements.forEach(audio => {
        audio.pause();
        audio.src = '';
      });
      audioElements.clear();

      // Revoke blob URLs
      blobUrls.forEach(url => {
        URL.revokeObjectURL(url);
      });
      blobUrls.clear();
    };
  }, []);

  const progress = (currentTime / duration) * 100 || 0;
  const remainingTime = duration - currentTime;

  return (
    <div
      className={`relative ${className}`}
      onMouseEnter={() => setIsHovering(true)}
      onMouseLeave={() => {
        setIsHovering(false);
        setShowSettings(false);
      }}
    >
      <div className="w-full bg-cue-surface rounded-cue-lg border border-white/[0.08] overflow-hidden">
        {type === 'video' && (
          <div
            className="relative mx-auto bg-black"
            // Size the box to the video's real shape: landscape fills the column
            // width; portrait is capped to a modest height (so vertical phone
            // videos don't dominate the list) with width following the aspect,
            // centered. object-contain handles any remaining gap. Before the real
            // aspect is known (from the poster, then confirmed by video metadata)
            // we reserve 16:9 rather than a fixed pixel height, so the box never
            // jumps — at worst it eases from 16:9 to the true ratio.
            style={
              videoAspect
                ? videoAspect >= 1
                  ? { aspectRatio: String(videoAspect), width: '100%' }
                  : { aspectRatio: String(videoAspect), height: '380px', maxWidth: '100%' }
                : { aspectRatio: '16 / 9', width: '100%' }
            }
            onClick={handleVideoClick}
          >
            {/* Video Element — `poster` shows the real first frame natively
                while the source buffers, so there's never a flash of black. */}
            <video
              ref={videoRef}
              src={videoSrc || undefined}
              poster={posterUrl || undefined}
              className="w-full h-full object-contain bg-black"
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={handleLoadedMetadata}
              onCanPlay={handleCanPlay}
              onLoadStart={() => setIsLoading(true)}
              preload="auto"
              muted={selectedAudioTrackId ? true : false}
            />

            {/* Poster layer — the recording's real first frame, sitting above the
                video until playback begins. A soft top-to-bottom scrim keeps the
                play button + controls legible over any frame. Fades out on play. */}
            {showPoster && (
              <div className="pointer-events-none absolute inset-0">
                <img
                  src={posterUrl}
                  alt=""
                  className="h-full w-full object-contain"
                  // The poster loads well before the heavy video metadata, and it
                  // carries the video's shape — so size the box from it to avoid
                  // the box rendering at the fallback height then snapping. The
                  // video's onLoadedMetadata still confirms it later.
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (!videoAspect && img.naturalWidth && img.naturalHeight) {
                      setVideoAspect(img.naturalWidth / img.naturalHeight);
                    }
                  }}
                  onError={() => setPosterFailed(true)}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-black/25" />
              </div>
            )}

            {/* Play/Pause Overlay */}
            {!isPlaying && (
              <button
                onClick={togglePlayPause}
                disabled={!isLoaded}
                className={`group/play absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 flex items-center justify-center rounded-full transition-all duration-200 shadow-cue-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 ${
                  isLoaded
                    ? 'bg-cue-lime hover:brightness-105 hover:scale-105 cursor-pointer'
                    : 'bg-cue-lime/85 cursor-wait'
                }`}
              >
                {isLoading ? (
                  <div className="w-8 h-8 border-2 border-cue-bg/30 border-t-cue-bg rounded-full animate-spin" />
                ) : (
                  <Play className="w-8 h-8 text-cue-bg ml-1" fill="currentColor" />
                )}
              </button>
            )}
          </div>
        )}

        {/* Audio Player with Waveform */}
        {type === 'audio' && (
          <div className={`relative w-full ${height} flex flex-col`} onClick={handleVideoClick}>
            {/* Hidden audio element */}
            <audio
              ref={audioRef}
              src={audioSrc || undefined}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={handleLoadedMetadata}
              onCanPlay={() => {
                handleCanPlay();
                setAudioReady(true);
              }}
              onLoadStart={() => setIsLoading(true)}
              preload="auto"
              className="hidden"
            />

            {/* Waveform Display */}
            <div className="flex-1 flex items-center justify-center bg-cue-bg p-8">
              {isLoading ? (
                <div className="flex items-center gap-3">
                  <div className="w-6 h-6 border-2 border-cue-lime/30 border-t-cue-lime rounded-full animate-spin" />
                  <span className="text-cue-muted text-sm">Loading audio...</span>
                </div>
              ) : audioSrc && audioRef.current && audioReady ? (
                <div className="w-full max-w-4xl">
                  {primaryWaveformData && primaryWaveformData.length > 0 ? (
                    <StaticWaveform
                      waveformData={primaryWaveformData}
                      currentTime={currentTime}
                      duration={duration}
                      height={120}
                      barColor="rgba(199, 240, 0, 0.25)"
                      progressColor="rgba(199, 240, 0, 0.9)"
                      className="rounded-cue"
                      onSeek={(time) => {
                        if (audioRef.current) {
                          audioRef.current.currentTime = time;
                        }
                      }}
                    />
                  ) : (
                    <SimpleAudioWaveform
                      audioElement={audioRef.current}
                      height={120}
                      barColor="rgba(199, 240, 0, 0.9)"
                      className="rounded-cue"
                    />
                  )}
                </div>
              ) : (
                <div className="text-cue-faint text-sm">No audio loaded</div>
              )}
            </div>

            {/* Play/Pause Overlay */}
            {!isPlaying && (
              <button
                onClick={togglePlayPause}
                disabled={!isLoaded}
                className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 flex items-center justify-center rounded-full transition-all shadow-cue-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 ${
                  isLoaded
                    ? 'bg-cue-lime hover:brightness-105 cursor-pointer'
                    : 'bg-cue-raised cursor-not-allowed opacity-50'
                }`}
              >
                {isLoading ? (
                  <div className="w-8 h-8 border-2 border-cue-bg/30 border-t-cue-bg rounded-full animate-spin" />
                ) : (
                  <Play className="w-8 h-8 text-cue-bg ml-1" fill="currentColor" />
                )}
              </button>
            )}
          </div>
        )}

        {/* Settings Icon - Left of Timer */}
        {audioTracks.length > 0 && (
          <div className={`absolute bottom-3 right-16 transition-opacity duration-200 ${isHovering || showSettings ? 'opacity-100' : 'opacity-0'}`}>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setShowSettings(!showSettings);
              }}
              className="p-2 rounded-full bg-black/60 backdrop-blur-md border border-white/10 text-white hover:text-cue-lime hover:bg-black/80 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
            >
              <Settings className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Settings Menu */}
        {showSettings && (
          <div className="absolute bottom-20 right-4 w-80 bg-cue-overlay/95 backdrop-blur-md rounded-cue-lg border border-white/[0.08] shadow-cue-panel z-50">
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08]">
              <h3 className="text-cue-text font-display font-medium tracking-tight">Settings</h3>
              <button
                onClick={() => setShowSettings(false)}
                className="text-cue-muted hover:text-cue-text transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Audio Track Selection */}
            {audioTracks.length > 0 && (
              <div className="border-b border-white/[0.08]">
                <div className="px-4 py-2 text-sm text-cue-muted">Audio Track ({audioTracks.length})</div>
                <div className="max-h-60 overflow-y-auto">
                  {/* Original Video Audio Option */}
                  <button
                    onClick={() => {
                      const currentAudio = getActiveAudioElement();
                      if (currentAudio) {
                        currentAudio.pause();
                        currentAudio.volume = 0;
                      }
                      setSelectedAudioTrackId(null);
                    }}
                    className="w-full px-4 py-3 text-left hover:bg-white/5 transition-colors flex items-center justify-between group"
                  >
                    <span className="text-cue-text text-sm">Original (Video Audio)</span>
                    {!selectedAudioTrackId && (
                      <Check className="w-4 h-4 text-cue-lime" />
                    )}
                  </button>

                  {/* Translated Audio Tracks */}
                  {audioTracks.map((track) => (
                    <button
                      key={track.id}
                      onClick={() => {
                        if (loadedTracks.has(track.id)) {
                          changeAudioTrack(track.id);
                        } else if (failedTracks.has(track.id)) {
                          // Retry loading
                          setFailedTracks(prev => {
                            const newSet = new Set(prev);
                            newSet.delete(track.id);
                            return newSet;
                          });
                          loadAudioTrack(track);
                        }
                      }}
                      disabled={loadingTracks.has(track.id)}
                      className={`w-full px-4 py-3 text-left hover:bg-white/5 transition-colors flex items-center justify-between group ${
                        loadingTracks.has(track.id) ? 'opacity-50 cursor-wait' : ''
                      }`}
                    >
                      <div className="flex-1">
                        <span className="text-cue-text text-sm">{track.name}</span>
                        {loadingTracks.has(track.id) && (
                          <span className="text-xs text-cue-warn ml-2 flex items-center gap-1">
                            <div className="w-3 h-3 border-2 border-cue-warn/30 border-t-cue-warn rounded-full animate-spin" />
                            Loading...
                          </span>
                        )}
                        {failedTracks.has(track.id) && (
                          <span className="text-xs text-cue-danger ml-2">(Failed - Click to retry)</span>
                        )}
                        {loadedTracks.has(track.id) && selectedAudioTrackId !== track.id && (
                          <span className="text-xs text-cue-success ml-2">(Ready)</span>
                        )}
                      </div>
                      {selectedAudioTrackId === track.id && (
                        <Check className="w-4 h-4 text-cue-lime" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Playback Speed */}
            <div>
              <div className="px-4 py-2 text-sm text-cue-muted">Playback Speed</div>
              <div className="px-4 pb-4">
                <div className="grid grid-cols-4 gap-2">
                  {playbackSpeeds.map((speed) => (
                    <button
                      key={speed}
                      onClick={() => changePlaybackSpeed(speed)}
                      className={`px-3 py-2 rounded-cue text-sm transition-colors ${
                        playbackSpeed === speed
                          ? 'bg-cue-lime text-cue-bg'
                          : 'bg-white/5 text-cue-muted hover:bg-white/10'
                      }`}
                    >
                      {speed}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Time Display */}
        <div className="absolute bottom-3 right-2 px-3 py-1.5 rounded-md bg-black/40 backdrop-blur-md border border-white/10">
          <div className="text-xs text-white/90 font-medium tabular-nums">
            {formatTime(remainingTime)}
          </div>
        </div>

        {/* Timeline */}
        <div
          ref={progressRef}
          className="absolute bottom-0 left-0 right-0 h-1 bg-white/10 cursor-pointer group"
          onClick={handleProgressClick}
        >
          <div
            className="absolute h-full bg-cue-lime transition-all"
            style={{ width: `${progress}%` }}
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 w-3 h-3 bg-cue-lime rounded-full shadow-lg opacity-0 group-hover:opacity-100 transition-opacity"
            style={{ left: `${progress}%`, marginLeft: '-6px' }}
          />
        </div>
      </div>
    </div>
  );
}
