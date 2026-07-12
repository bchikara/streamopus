'use client';

import { Music, Grid3x3, List, Upload } from 'lucide-react';
import { TrackTile, AudioTrack } from './TrackTile';

interface MediaTrackListProps {
  viewMode: 'grid' | 'list';
  setViewMode: (mode: 'grid' | 'list') => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  filteredTracks: AudioTrack[];
  selectedTrack: AudioTrack | null;
  playMode: 'preview' | 'live';
  showOptions: string | null;
  setShowOptions: (id: string | null) => void;
  onTrackSelect: (track: AudioTrack) => void;
  onRename: (id: string) => void;
  onDelete: (id: string) => void;
  onUploadClick: () => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  formatTime: (seconds: number) => string;
}

export function MediaTrackList({
  viewMode,
  setViewMode,
  searchQuery,
  setSearchQuery,
  filteredTracks,
  selectedTrack,
  playMode,
  showOptions,
  setShowOptions,
  onTrackSelect,
  onRename,
  onDelete,
  onUploadClick,
  fileInputRef,
  onFileChange,
  formatTime,
}: MediaTrackListProps) {
  return (
    <>
      {/* Search and View Toggle */}
      <div className="p-4 space-y-3 border-b border-white/10">
        <div className="flex items-center gap-2">
          <input
            type="text"
            placeholder="Search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="flex-1 bg-white/5 border border-white/[0.08] rounded-cue px-3 py-2 text-cue-text text-sm placeholder-cue-faint focus:outline-none focus:border-cue-lime/25"
          />
          <button
            onClick={() => setViewMode('grid')}
            className={`p-2 rounded-cue transition-colors ${
              viewMode === 'grid' ? 'bg-cue-lime text-cue-bg' : 'bg-white/5 text-cue-muted hover:text-cue-text'
            }`}
          >
            <Grid3x3 className="w-5 h-5" />
          </button>
          <button
            onClick={() => setViewMode('list')}
            className={`p-2 rounded-cue transition-colors ${
              viewMode === 'list' ? 'bg-cue-lime text-cue-bg' : 'bg-white/5 text-cue-muted hover:text-cue-text'
            }`}
          >
            <List className="w-5 h-5" />
          </button>
        </div>

        {/* Upload Button */}
        <button
          onClick={() => playMode !== 'live' && onUploadClick()}
          disabled={playMode === 'live'}
          className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-cue transition-colors font-medium text-sm ${
            playMode === 'live'
              ? 'bg-cue-raised text-cue-faint cursor-not-allowed opacity-50'
              : 'bg-cue-lime hover:bg-cue-lime/90 text-cue-bg'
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
          onChange={onFileChange}
          className="hidden"
        />
      </div>

      {/* Track Browser */}
      <div className="flex-1 overflow-y-auto p-4">
        {/* Live Mode Lock Banner */}
        {playMode === 'live' && (
          <div className="mb-4 p-3 bg-cue-danger/10 border border-cue-danger/30 rounded-cue flex items-start gap-3">
            <svg className="w-5 h-5 text-cue-danger flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
            <div>
              <p className="text-cue-danger text-sm font-medium">Track selection locked</p>
              <p className="text-cue-danger/80 text-xs mt-1">
                Click "Stop Live" to change tracks
              </p>
            </div>
          </div>
        )}

        {filteredTracks.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center py-12">
            <Music className="w-16 h-16 text-cue-faint mb-4" />
            <p className="text-cue-muted text-sm">
              {searchQuery ? 'No tracks found' : 'No audio tracks available'}
            </p>
            <p className="text-cue-faint text-xs mt-1">
              {searchQuery ? 'Try a different search' : 'Upload audio files to get started'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Preset Tracks Section */}
            {filteredTracks.some(t => t.isPreset) && (
              <div>
                <h4 className="text-cue-muted text-xs font-semibold uppercase tracking-wider mb-2 px-1">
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
                      onSelect={onTrackSelect}
                      onShowOptions={(id) => setShowOptions(showOptions === id ? null : id)}
                      showOptions={showOptions === track.id}
                      onRename={onRename}
                      onDelete={onDelete}
                      formatTime={formatTime}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* User Uploaded Tracks Section */}
            {filteredTracks.some(t => !t.isPreset) && (
              <div>
                <h4 className="text-cue-muted text-xs font-semibold uppercase tracking-wider mb-2 px-1">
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
                      onSelect={onTrackSelect}
                      onShowOptions={(id) => setShowOptions(showOptions === id ? null : id)}
                      showOptions={showOptions === track.id}
                      onRename={onRename}
                      onDelete={onDelete}
                      formatTime={formatTime}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
