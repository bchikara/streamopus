'use client';

import { Upload } from 'lucide-react';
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
  /** The pad's key as shown and whether it is a music bed. */
  padInfo?: (track: AudioTrack) => { key: string | null; bed: boolean };
  /** Under the pads: the selected sound's settings and the board's keys. */
  footer?: React.ReactNode;
  /** Pads can change sound while playing to everyone (the board's own sound path keeps the room track). */
  switchWhileLive?: boolean;
}

function Pads({ title, tracks, p }: { title: string; tracks: AudioTrack[]; p: MediaTrackListProps }) {
  if (!tracks.length) return null;
  return (
    <section>
      <h4 className="mb-2 text-[13px] font-semibold text-black">{title}</h4>
      <div className="grid grid-cols-2 gap-2">
        {tracks.map((track) => (
          <TrackTile
            key={track.id}
            track={track}
            isSelected={p.selectedTrack?.id === track.id}
            isLocked={p.playMode === 'live' && !p.switchWhileLive}
            onSelect={p.onTrackSelect}
            onShowOptions={(id) => p.setShowOptions(p.showOptions === id ? null : id)}
            showOptions={p.showOptions === track.id}
            onRename={p.onRename}
            onDelete={p.onDelete}
            formatTime={p.formatTime}
            keyHint={p.padInfo?.(track).key}
            bed={p.padInfo?.(track).bed}
          />
        ))}
      </div>
    </section>
  );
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
  padInfo,
  footer,
  switchWhileLive,
}: MediaTrackListProps) {
  const p: MediaTrackListProps = { viewMode, setViewMode, searchQuery, setSearchQuery, filteredTracks, selectedTrack, playMode, showOptions, setShowOptions, onTrackSelect, onRename, onDelete, onUploadClick, fileInputRef, onFileChange, formatTime, padInfo, switchWhileLive };
  const isBed = (t: AudioTrack) => Boolean(padInfo?.(t).bed);
  const live = playMode === 'live';
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      {live && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-black">{switchWhileLive ? 'Everyone hears the sounds you play.' : 'Everyone hears this sound. Stop it to pick another.'}</p>}
      {filteredTracks.length > 8 && (
        <input
          type="search"
          placeholder="Find a sound"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] text-black placeholder:text-[#4A4E55] focus:outline-none"
        />
      )}
      {filteredTracks.length === 0 && searchQuery && <p className="text-[13px] text-[#4A4E55]">No sound matches “{searchQuery}”.</p>}
      <Pads title="Music beds" tracks={filteredTracks.filter(isBed)} p={p} />
      <Pads title="Your sounds" tracks={filteredTracks.filter((t) => !t.isPreset && !isBed(t))} p={p} />
      <Pads title="Built in" tracks={filteredTracks.filter((t) => t.isPreset && !isBed(t))} p={p} />
      <button
        type="button"
        onClick={() => !live && onUploadClick()}
        disabled={live}
        className="flex w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-dashed border-black/40 py-2.5 text-[14px] font-medium text-black transition-colors hover:border-black hover:bg-[#F6F7F8] disabled:opacity-40"
      >
        <Upload className="h-4 w-4" /> Add your own sound
      </button>
      <input ref={fileInputRef} type="file" accept="audio/*" multiple onChange={onFileChange} className="hidden" />
      {footer}
    </div>
  );
}
