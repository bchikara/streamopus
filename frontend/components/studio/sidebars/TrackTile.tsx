'use client';

import { Music, MoreVertical, Edit2, Trash2 } from 'lucide-react';

export interface AudioTrack {
  id: string;
  name: string;
  filename?: string; // For preset tracks
  blob?: Blob; // For user-uploaded tracks
  url?: string; // Lazy-loaded blob URL
  duration?: number;
  color: string;
  isPreset: boolean;
}

export function TrackTile({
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
          className={`aspect-square rounded-cue-lg flex items-center justify-center transition-all border-2 relative ${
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
            <div className="absolute inset-0 flex items-center justify-center bg-black/40 rounded-cue-lg">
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
          className={`flex items-center gap-3 p-3 rounded-cue transition-all relative ${
            isLocked
              ? 'opacity-50 cursor-not-allowed bg-cue-soft border border-transparent'
              : 'cursor-pointer ' + (isSelected
                  ? 'bg-cue-hover border border-cue-lime'
                  : 'bg-cue-soft hover:bg-cue-hover border border-transparent')
          }`}
          title={isLocked ? 'Stop streaming to change tracks' : ''}
        >
          <div
            className="w-10 h-10 rounded-cue flex items-center justify-center flex-shrink-0 relative"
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
            <p className="text-cue-text text-sm font-medium truncate">{track.name}</p>
            <p className="text-cue-muted text-xs">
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
              className="p-2 hover:bg-cue-hover rounded-cue transition-colors"
            >
              <MoreVertical className="w-4 h-4 text-cue-muted" />
            </button>
          )}
        </div>
      )}

      {/* Options Dropdown - Only for user tracks */}
      {!track.isPreset && showOptions && (
        <div className="absolute right-0 top-full mt-1 bg-cue-overlay border border-cue-hair rounded-cue shadow-cue-panel z-50 overflow-hidden min-w-[140px]">
          <button
            onClick={() => onRename(track.id)}
            className="w-full flex items-center gap-2 px-3 py-2 hover:bg-cue-hover text-cue-text text-sm transition-colors"
          >
            <Edit2 className="w-4 h-4" />
            Rename
          </button>
          <button
            onClick={() => onDelete(track.id)}
            className="w-full flex items-center gap-2 px-3 py-2 hover:bg-cue-danger/20 text-cue-danger text-sm transition-colors"
          >
            <Trash2 className="w-4 h-4" />
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
