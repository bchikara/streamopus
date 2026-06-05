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
          onClick={() => playMode !== 'live' && onUploadClick()}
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
          onChange={onFileChange}
          className="hidden"
        />
      </div>

      {/* Track Browser */}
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
