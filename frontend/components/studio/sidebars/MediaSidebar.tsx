'use client';

import { logger } from '@/lib/logger';

import { useState, useRef, useEffect } from 'react';
import { X } from 'lucide-react';
import { PRESET_AUDIO_TRACKS } from '@/lib/presetAudio';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useSocket } from '@/contexts/SocketContext';
import { useToast } from '@/contexts/ToastContext';
import { Sheet } from '@/components/cue/Sheet';
import { AudioTrack } from './TrackTile';
import { MediaTrackList } from './MediaTrackList';
import { MediaAudioPlayer } from './MediaAudioPlayer';
import { ClipPanel } from '@/components/studio/playback/ClipPanel';
import { sendClip, useClip } from '@/components/studio/playback/clipApi';
import { useAuth } from '@/contexts/auth/AuthContext';
import { useBoardPrefs } from '@/lib/audio/boardPrefsStore';
import { padPrefs, setPad, type PadPrefs } from '@/lib/audio/boardPrefs';
import { keyLabel } from '@/lib/audio/padKeys';
import { useBoardAudio } from './useBoardAudio';
import { usePadHotkeys } from './usePadHotkeys';
import { BoardKeys, PadSettings } from './PadSettings';

interface MediaSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  isHost: boolean;
  /** Keys scenes use as hotkeys: they win over pad keys without a modifier. */
  sceneKeys?: string[];
}

const NO_KEYS: string[] = [];

export default function MediaSidebar({ isOpen, onClose, isHost, sceneKeys = NO_KEYS }: MediaSidebarProps) {
  const { startMediaAudioStream, stopMediaAudioStream, getRoom, sessionId } = useResilientStudio();
  const { user } = useAuth();
  const [board, updateBoard] = useBoardPrefs(String(user?.id ?? ''));
  const { media } = useClip(sessionId);
  const { socket } = useSocket();
  const { showToast } = useToast();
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
  // Soundboard settings per sound (music bed or effect, duck, loop, key) and the board's sound path (useBoardAudio.ts).
  const padOf = (t: AudioTrack): PadPrefs => padPrefs(board, t.id, t.category);
  const selectedPad = selectedTrack ? padOf(selectedTrack) : null;
  const isBed = selectedPad?.kind === 'bed';
  const boardAudio = useBoardAudio({ audioRef, getRoom, live: playMode === 'live', duck: Boolean(selectedPad?.duck), volume });
  const savePad = (t: AudioTrack, next: PadPrefs) => {
    updateBoard((b) => setPad(b, t.id, next));
    if (selectedTrack?.id === t.id) setIsLooping(next.loop);
  };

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
    category: preset.category,
  }));

  // Combine preset and user tracks
  const allTracks = [...presetTracks, ...userTracks];

  // Filter tracks based on search
  const filteredTracks = allTracks.filter(track =>
    track.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // Lazy load audio URL for a track
  const loadTrackUrl = async (track: AudioTrack): Promise<string> => {
    if (loadedTrackUrls.has(track.id)) {
      return loadedTrackUrls.get(track.id)!;
    }

    let url: string;

    if (track.isPreset && track.filename) {
      try {
        const response = await fetch(`/audio/${track.filename}`);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        const blob = await response.blob();
        url = URL.createObjectURL(blob);
      } catch (error) {
        logger.error(`❌ [Media] Failed to load preset audio: ${track.name}`, error);
        throw new Error(`Audio file not found: ${track.filename}. Please add the file to /public/audio/`);
      }
    } else if (track.blob) {
      url = URL.createObjectURL(track.blob);
    } else if (track.url) {
      url = track.url;
    } else {
      throw new Error('Track has no valid source');
    }

    setLoadedTrackUrls(prev => new Map(prev).set(track.id, url));

    const audio = new Audio(url);
    audio.onloadedmetadata = () => {
      if (track.isPreset) {
        const trackIndex = presetTracks.findIndex(t => t.id === track.id);
        if (trackIndex >= 0) {
          presetTracks[trackIndex].duration = audio.duration;
        }
      } else {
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
      }
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Handle track selection - lazy load on demand
  const handleTrackSelect = async (track: AudioTrack) => {
    if (playMode === 'live' && !boardAudio.ownsVolume) {
      showToast('warning', 'Stop the sound for everyone before picking another.');
      return;
    }

    try {
      const wasPlaying = isPlaying;

      setSelectedTrack(track);
      setIsLooping(padOf(track).loop);
      boardAudio.start(padOf(track).kind === 'bed');
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);

      const url = await loadTrackUrl(track);

      if (audioRef.current) {
        audioRef.current.src = url;
        audioRef.current.load();

        let metadataLoaded = false;

        const handleMetadataLoaded = async () => {
          if (audioRef.current) {
            metadataLoaded = true;
            const dur = audioRef.current.duration;
            setDuration(dur);

            if (wasPlaying) {
              try {
                await audioRef.current.play();
                setIsPlaying(true);
              } catch (error) {
                logger.error('❌ [Media] Auto-play failed:', error);
              }
            }
          }
        };

        audioRef.current.removeEventListener('loadedmetadata', handleMetadataLoaded);
        audioRef.current.addEventListener('loadedmetadata', handleMetadataLoaded, { once: true });

        setTimeout(async () => {
          if (metadataLoaded) return;

          if (audioRef.current && audioRef.current.duration && !isNaN(audioRef.current.duration)) {
            setDuration(audioRef.current.duration);

            if (wasPlaying && audioRef.current.paused) {
              try {
                await audioRef.current.play();
                setIsPlaying(true);
              } catch (error) {
                logger.error('❌ [Media] Auto-play failed (fallback):', error);
              }
            }
          }
        }, 500);
      }
    } catch (error) {
      logger.error('[Media] Failed to load track:', error);
      showToast('error', `Couldn’t load “${track.name}”. The file may be missing or unsupported.`);
    }
  };

  // Toggle play/pause
  const togglePlayPause = async () => {
    if (!audioRef.current || !selectedTrack) return;

    if (isPlaying) {
      if (isBed) await boardAudio.fadeOut();
      audioRef.current.pause();
      setIsPlaying(false);

      if (playMode === 'live' && socket && isHost) {
        socket.emit('media:pause', {
          trackId: selectedTrack.id,
          currentTime: audioRef.current.currentTime,
          filename: selectedTrack.filename || selectedTrack.name,
        });
      }
    } else {
      try {
        boardAudio.wake();
        boardAudio.start(isBed);
        await audioRef.current.play();
        setIsPlaying(true);

        if (playMode === 'live' && socket && isHost) {
          socket.emit('media:play', {
            trackId: selectedTrack.id,
            trackName: selectedTrack.name,
            currentTime: audioRef.current.currentTime,
            isLooping,
            filename: selectedTrack.filename || selectedTrack.name,
          });
        }
      } catch (error) {
        logger.error('[Media] Failed to play audio:', error);
        showToast('error', 'Couldn’t play that track. Check your browser’s audio permissions and try again.');
      }
    }
  };

  // Toggle between Preview and Live mode
  const togglePlayMode = async (mode: 'preview' | 'live') => {
    const previousMode = playMode;
    setPlayMode(mode);

    if (!audioRef.current || !selectedTrack) return;

    if (mode === 'live') {
      if (audioRef.current.paused) {
        logger.warn('[Media] Go Live blocked: audio is paused (browsers block autoplay)');
        showToast('warning', 'Press play first, then Play to everyone. Browsers block sound from starting on its own.');
        setPlayMode(previousMode);
        return;
      }

      audioRef.current.loop = isLooping;

      try {
        await startMediaAudioStream(audioRef.current);
      } catch (error) {
        logger.error('❌ [Media] Failed to start media stream:', error);
        setPlayMode(previousMode);
        return;
      }

      if (isPlaying && socket && isHost) {
        socket.emit('media:play', {
          trackId: selectedTrack.id,
          trackName: selectedTrack.name,
          currentTime: audioRef.current.currentTime,
          isLooping,
          filename: selectedTrack.filename || selectedTrack.name,
        });
      } else if (!isPlaying && socket && isHost) {
        socket.emit('media:pause', {
          trackId: selectedTrack.id,
          currentTime: audioRef.current.currentTime,
          filename: selectedTrack.filename || selectedTrack.name,
        });
      }
    } else if (mode === 'preview') {
      if (previousMode === 'live') {
        // A music bed fades out for everyone before the room track goes.
        if (isBed && !audioRef.current.paused) await boardAudio.fadeOut();
        stopMediaAudioStream();

        if (socket && isHost) {
          socket.emit('media:stop');
        }
        // "Stop for everyone" means the sound stops, here too (owner, 2026-11-12):
        // it used to keep playing for the host, which read as the stop not working.
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        setIsPlaying(false);
        setCurrentTime(0);
      }

      audioRef.current.muted = false;
    }
  };

  // Audio time update
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const updateTime = () => setCurrentTime(audio.currentTime);

    const updateDuration = () => {
      const dur = audio.duration;
      if (!isNaN(dur) && dur > 0) setDuration(dur);
    };

    const handleEnded = async () => {
      if (!audio.loop) {
        setIsPlaying(false);
        setCurrentTime(0);

        if (playMode === 'live' && socket && isHost && selectedTrack) {
          stopMediaAudioStream();
          socket.emit('media:ended', {
            trackId: selectedTrack.id,
            filename: selectedTrack.filename || selectedTrack.name,
          });
        }
      } else {
        if (playMode === 'live' && socket && isHost && selectedTrack) {
          socket.emit('media:loop', {
            trackId: selectedTrack.id,
            filename: selectedTrack.filename || selectedTrack.name,
          });
        }
      }
    };

    const handlePlay = () => setIsPlaying(true);
    const handlePause = () => setIsPlaying(false);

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
  }, [isLooping, playMode, socket, isHost, selectedTrack, stopMediaAudioStream]);

  // Update volume
  useEffect(() => {
    if (audioRef.current) {
      // Once the board's sound path runs, the level is set there and the player stays at full.
      audioRef.current.volume = boardAudio.ownsVolume ? 1 : volume;
    }
  }, [volume, boardAudio.ownsVolume]);

  useEffect(() => { if (audioRef.current) audioRef.current.loop = isLooping; }, [isLooping]);

  // A pad's key: the selected sound plays or stops; another sound is picked and played.
  const playPad = async (id: string) => {
    const track = allTracks.find((t) => t.id === id);
    const el = audioRef.current;
    if (!track || !el) return;
    boardAudio.wake();
    if (selectedTrack?.id === track.id) { await togglePlayPause(); return; }
    await handleTrackSelect(track);
    if (playMode === 'live' && !boardAudio.ownsVolume) return;
    boardAudio.start(padOf(track).kind === 'bed');
    await el.play().catch((err: unknown) => logger.warn('[Media] Pad key could not start the sound', { error: String(err) }));
  };

  // Stop all: the board (fading a bed, and off the room) and a clip playing into the show.
  const stopAll = async () => {
    const el = audioRef.current;
    if (playMode === 'live') await togglePlayMode('preview');
    else if (el && !el.paused) { if (isBed) await boardAudio.fadeOut(); el.pause(); el.currentTime = 0; }
    if (sessionId && media?.playing) void sendClip(sessionId, { op: 'pause' });
  };

  usePadHotkeys({ enabled: isHost, prefs: board, sceneKeys, onPad: (id) => void playPad(id), onStopAll: () => void stopAll() });

  // Handle seek
  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = parseFloat(e.target.value);
    setCurrentTime(newTime);
    if (audioRef.current) {
      audioRef.current.currentTime = newTime;

      if (playMode === 'live' && socket && isHost && selectedTrack) {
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
    if (!track || track.isPreset) return;

    setUserTracks(prev => prev.filter(t => t.id !== trackId));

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
    if (!track || track.isPreset) return;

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

  // Cleanup blob URLs on unmount
  useEffect(() => {
    return () => {
      loadedTrackUrls.forEach(url => URL.revokeObjectURL(url));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional unmount-only cleanup; adding loadedTrackUrls would revoke URLs that are still in use whenever the map changes
  }, []);

  // Ensure audio element is never muted on mount
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = false;
      audioRef.current.volume = volume;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only initializer; ongoing volume changes are handled by the dedicated volume effect above
  }, []);

  return (
    <>
      {/* Hidden audio element - plays in background, never muted */}
      <audio
        ref={audioRef}
        preload="metadata"
        autoPlay={false}
        muted={false}
        className="hidden"
      />

      {/* Asset library: a reference surface you pull from while running the room,
          so non-modal. The <audio> element above stays mounted outside this
          block on purpose — it is the playback engine, and unmounting it on
          close would cut whatever is currently going out to the stream. */}
      <Sheet
        open={isOpen}
        onClose={onClose}
        side="right"
        width="w-[360px]"
        docked
        bodyClassName="flex min-h-0 flex-1 flex-col"
        header={
          <div className="flex-shrink-0 border-b-[1.5px] border-black px-4 py-3.5">
            <div className="flex items-center justify-between">
              <h2 id="cue-sheet-title" className="font-tape-display text-[18px] font-medium text-black">Sounds</h2>
              <button type="button" onClick={onClose} aria-label="Close sounds" className="grid h-8 w-8 max-sm:h-11 max-sm:w-11 place-items-center rounded-full text-black hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-0.5 text-[13px] text-[#4A4E55]">Play a sound into the show. While recording it is saved as its own track.</p>
          </div>
        }
      >

            <ClipPanel />
            <MediaTrackList
              viewMode={viewMode}
              setViewMode={setViewMode}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              filteredTracks={filteredTracks}
              selectedTrack={selectedTrack}
              playMode={playMode}
              showOptions={showOptions}
              setShowOptions={setShowOptions}
              onTrackSelect={handleTrackSelect}
              onRename={handleRenameTrack}
              onDelete={handleDeleteTrack}
              onUploadClick={() => fileInputRef.current?.click()}
              fileInputRef={fileInputRef}
              onFileChange={handleFileUpload}
              formatTime={formatTime}
              padInfo={(t) => { const p = padOf(t); return { key: p.key ? keyLabel(p.key, board.modifier) : null, bed: p.kind === 'bed' }; }}
              switchWhileLive={boardAudio.ownsVolume}
              footer={isHost ? (
                <div className="space-y-4 pt-2">
                  {selectedTrack && selectedPad && <PadSettings name={selectedTrack.name} pad={selectedPad} board={board} sceneKeys={sceneKeys} onChange={(next) => savePad(selectedTrack, next)} />}
                  <BoardKeys board={board} sceneKeys={sceneKeys} onChange={(next) => updateBoard(() => next)} />
                </div>
              ) : null}
            />

            {selectedTrack && (
              <MediaAudioPlayer
                selectedTrack={selectedTrack}
                isPlaying={isPlaying}
                isLooping={isLooping}
                setIsLooping={(loop) => selectedTrack && selectedPad ? savePad(selectedTrack, { ...selectedPad, loop }) : setIsLooping(loop)}
                playMode={playMode}
                currentTime={currentTime}
                duration={duration}
                volume={volume}
                setVolume={setVolume}
                isHost={isHost}
                onTogglePlayPause={togglePlayPause}
                onSeek={handleSeek}
                onTogglePlayMode={togglePlayMode}
                formatTime={formatTime}
              />
            )}
      </Sheet>
    </>
  );
}
