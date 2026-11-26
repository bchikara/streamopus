'use client';

import { Lock, MoreVertical, Edit2, Trash2 } from 'lucide-react';

export interface AudioTrack {
  id: string;
  name: string;
  filename?: string; // For preset tracks
  blob?: Blob; // For user-uploaded tracks
  url?: string; // Lazy-loaded blob URL
  duration?: number;
  color: string;
  isPreset: boolean;
  /** Built-in sounds: 'music' starts as a music bed (lib/audio/boardPrefs.ts). */
  category?: string;
}

/** One soundboard pad: outlined, lime when it is the selected sound. */
export function TrackTile({
  track,
  isSelected,
  isLocked,
  onSelect,
  onShowOptions,
  showOptions,
  onRename,
  onDelete,
  formatTime,
  keyHint,
  bed = false,
}: {
  track: AudioTrack;
  /** The pad's hotkey as shown ('1', 'Alt+A'), Stream Deck style. */
  keyHint?: string | null;
  /** A music bed: fades in and out, usually ducks. */
  bed?: boolean;
  /** Kept for callers; pads have one layout. */
  viewMode?: 'grid' | 'list';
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
      <button
        type="button"
        onClick={() => !isLocked && onSelect(track)}
        disabled={isLocked && !isSelected}
        aria-pressed={isSelected}
        title={isLocked ? 'Stop playing to everyone to change sounds' : undefined}
        className={`flex h-[64px] w-full flex-col justify-center rounded-[14px] border-[1.5px] border-black px-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black disabled:cursor-not-allowed disabled:opacity-40 ${
          isSelected ? 'bg-[#C7F000]' : 'bg-white hover:bg-[#F6F7F8]'
        }`}
      >
        <span className="flex items-center gap-1.5 truncate pr-6 text-[14px] font-medium text-black">
          {isLocked && !isSelected && <Lock className="h-3 w-3 shrink-0" />}
          <span className="truncate">{track.name}</span>
        </span>
        <span className="flex items-center gap-1.5 text-[12px] text-[#4A4E55]">
          {track.duration ? <span>{formatTime(track.duration)}</span> : null}
          {bed && <span>Bed</span>}
        </span>
      </button>
      {keyHint && (
        <kbd aria-hidden className="pointer-events-none absolute bottom-1.5 right-1.5 rounded-[6px] border-[1.5px] border-black bg-white px-1.5 text-[11px] font-semibold leading-[18px] text-black" data-testid="pad-key-hint">
          {keyHint}
        </kbd>
      )}
      {!track.isPreset && !isLocked && (
        <button
          type="button"
          aria-label={`Options for ${track.name}`}
          onClick={() => onShowOptions(track.id)}
          className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full text-[#4A4E55] hover:bg-black/5 hover:text-black"
        >
          <MoreVertical className="h-4 w-4" />
        </button>
      )}
      {!track.isPreset && showOptions && (
        <div className="absolute right-0 top-full z-50 mt-1 min-w-[140px] overflow-hidden rounded-[12px] border-[1.5px] border-black bg-white py-1">
          <button type="button" onClick={() => onRename(track.id)} className="flex w-full items-center gap-2 px-3 py-2 text-[13px] text-black hover:bg-[#F6F7F8]">
            <Edit2 className="h-4 w-4" /> Rename
          </button>
          <button type="button" onClick={() => onDelete(track.id)} className="flex w-full items-center gap-2 px-3 py-2 text-[13px] text-[#C42A14] hover:bg-[#F6F7F8]">
            <Trash2 className="h-4 w-4" /> Delete
          </button>
        </div>
      )}
    </div>
  );
}
