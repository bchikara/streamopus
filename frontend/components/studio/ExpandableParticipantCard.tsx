'use client';

import React, { useState, useEffect } from 'react';
import {
  ChevronDown,
  Video,
  VideoOff,
  Mic,
  MicOff,
  Monitor,
  Music,
  Eye,
  EyeOff,
  Trash2,
  Edit2,
  Check,
  X,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Source, AdvancedAudioSettings, SourceAudioControls } from './SourceAudioControls';

interface ExpandableParticipantCardProps {
  participantId: string;
  name: string;
  role: string;
  resolution: string;
  isCameraOn: boolean;
  isMicOn: boolean;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onToggleCamera?: () => void;
  onToggleMicrophone?: () => void;
  sources: Source[];
  onRemoveSource?: (sourceId: string) => void;
  onToggleSourceVisibility?: (sourceId: string) => void;
  onRenameSource?: (sourceId: string, newName: string) => void;
  onVolumeChange?: (sourceId: string, volume: number) => void;
  onToggleMute?: (sourceId: string) => void;
  advancedAudioSettings?: Map<string, AdvancedAudioSettings>; // Source ID -> Advanced settings
  onAdvancedAudioChange?: (sourceId: string, settings: Partial<AdvancedAudioSettings>) => void;
}

export default function ExpandableParticipantCard({
  participantId,
  name,
  role,
  resolution,
  isCameraOn,
  isMicOn,
  isExpanded,
  onToggleExpand,
  onToggleCamera,
  onToggleMicrophone,
  sources,
  onRemoveSource,
  onToggleSourceVisibility,
  onRenameSource,
  onVolumeChange,
  onToggleMute,
  advancedAudioSettings,
  onAdvancedAudioChange,
}: ExpandableParticipantCardProps) {
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const handleStartEdit = (source: Source) => {
    setEditingSourceId(source.id);
    setEditingName(source.name);
  };

  const handleSaveEdit = () => {
    if (editingSourceId && editingName.trim() && onRenameSource) {
      onRenameSource(editingSourceId, editingName.trim());
    }
    setEditingSourceId(null);
    setEditingName('');
  };

  const handleCancelEdit = () => {
    setEditingSourceId(null);
    setEditingName('');
  };

  const getSourceIcon = (type: string) => {
    switch (type) {
      case 'video':
        return <Video className="w-6 h-6 text-blue-400" />;
      case 'audio':
        return <Mic className="w-6 h-6 text-purple-400" />;
      case 'screen':
        return <Monitor className="w-6 h-6 text-green-400" />;
      case 'media':
        return <Music className="w-6 h-6 text-pink-400" />;
      default:
        return <Video className="w-6 h-6 text-gray-400" />;
    }
  };

  const getSourceBgColor = (type: string) => {
    switch (type) {
      case 'video':
        return 'bg-blue-500/10 border-blue-500/30';
      case 'audio':
        return 'bg-purple-500/10 border-purple-500/30';
      case 'screen':
        return 'bg-green-500/10 border-green-500/30';
      case 'media':
        return 'bg-pink-500/10 border-pink-500/30';
      default:
        return 'bg-gray-500/10 border-gray-500/30';
    }
  };

  const hasAudio = (source: Source) => {
    if (!source.stream) return false;
    return source.stream.getAudioTracks().length > 0;
  };

  // Control all source tracks based on visibility (for video and non-audio sources)
  useEffect(() => {
    sources.forEach(source => {
      if (!source.stream) return;

      const videoTracks = source.stream.getVideoTracks();

      // Enable/disable video tracks based on visibility
      videoTracks.forEach(track => {
        track.enabled = source.visible;
      });

      // Audio tracks for sources with audio are handled by SourceAudioControls
      // For video-only sources, control audio based on visibility
      if (!hasAudio(source)) {
        const audioTracks = source.stream.getAudioTracks();
        audioTracks.forEach(track => {
          track.enabled = source.visible;
        });
      }
    });
  }, [sources]);

  return (
    <div className="group/card relative">
      {/* Animated background glow */}
      <div className="absolute -inset-0.5 bg-gradient-to-r from-opus-purple-600 via-blue-600 to-opus-purple-600 rounded-3xl opacity-0 group-hover/card:opacity-20 blur-xl transition-all duration-500 animate-gradient-xy" />

      <div className="relative bg-gradient-to-br from-[#1e2139]/95 via-[#1a1d2e]/95 to-[#16182a]/98 backdrop-blur-2xl border border-white/10 rounded-3xl overflow-hidden shadow-2xl hover:shadow-opus-purple-500/20 transition-all duration-500 hover:border-opus-purple-500/40">
        {/* Scan line effect */}
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-white/[0.02] to-transparent pointer-events-none animate-scan" />

        {/* Main Participant Info */}
        <div
          className="p-4 relative group/header"
        >
          {/* Dynamic gradient overlay */}
          <div className="absolute inset-0 bg-gradient-to-r from-opus-purple-600/10 via-blue-600/5 to-transparent opacity-0 group-hover/header:opacity-100 transition-all duration-300 pointer-events-none" />

          <div className="relative z-10 space-y-4">
            {/* Row 1: Avatar + Name + Badges */}
            <div className="flex items-center gap-3">
              {/* Avatar with status indicator */}
              <div className="relative group/avatar flex-shrink-0">
                {/* Glow effect */}
                <div className="absolute -inset-1 bg-gradient-to-br from-green-500/30 to-emerald-500/30 rounded-2xl blur-md opacity-75" />

                {/* Avatar */}
                <div className="relative w-12 h-12 rounded-2xl bg-gradient-to-br from-opus-purple-500 to-opus-purple-700 flex items-center justify-center shadow-xl border border-white/10 group-hover/avatar:scale-105 transition-transform duration-300">
                  <span className="text-white font-bold text-lg drop-shadow-md">
                    {name.charAt(0).toUpperCase()}
                  </span>
                </div>

                {/* Status indicator - smaller and cleaner */}
                <div className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 bg-green-500 border-2 border-[#1a1d2e] rounded-full shadow-md">
                  <div className="absolute inset-0 bg-green-400 rounded-full animate-ping opacity-60" />
                </div>
              </div>

              {/* Name + Badges */}
              <div className="flex-1 overflow-hidden space-y-1.5">
                {/* Name */}
                <h3 className="text-white font-bold text-sm tracking-tight">{name}</h3>

                {/* Badges inline */}
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Live indicator - compact */}
                  <div className="flex items-center gap-1 px-2 py-0.5 bg-red-500/15 border border-red-500/30 rounded-md">
                    <div className="w-1 h-1 bg-red-500 rounded-full animate-pulse" />
                    <span className="text-[9px] font-bold text-red-400 uppercase tracking-wide">Live</span>
                  </div>

                  {/* Role badge - compact */}
                  <div className="px-2 py-0.5 bg-opus-purple-500/15 border border-opus-purple-500/30 rounded-md">
                    <span className="text-[9px] font-bold text-opus-purple-300 uppercase tracking-wide">
                      {role}
                    </span>
                  </div>

                  {/* Resolution badge - compact */}
                  <div className="px-2 py-0.5 bg-blue-500/15 border border-blue-500/30 rounded-md">
                    <span className="text-[9px] font-bold text-blue-400 uppercase tracking-wide">{resolution}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Row 2: Control Buttons - Sleek and Modern */}
            <div className="flex items-center gap-2">
              {/* Mic Status - Cleaner design */}
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={onToggleMicrophone}
                className={`relative w-9 h-9 rounded-lg flex items-center justify-center border transition-all cursor-pointer group/btn ${
                  isMicOn
                    ? 'bg-white/5 border-white/10 hover:border-green-500/40'
                    : 'bg-red-500/10 border-red-500/30 hover:border-red-500/50'
                }`}
                title={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
              >
                {isMicOn ? (
                  <Mic className={`w-4 h-4 transition-colors ${isMicOn ? 'text-gray-300 group-hover/btn:text-green-400' : 'text-red-400'}`} />
                ) : (
                  <MicOff className="w-4 h-4 text-red-400" />
                )}
              </motion.button>

              {/* Camera Status - Cleaner design */}
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={onToggleCamera}
                className={`relative w-9 h-9 rounded-lg flex items-center justify-center border transition-all cursor-pointer group/btn ${
                  isCameraOn
                    ? 'bg-white/5 border-white/10 hover:border-blue-500/40'
                    : 'bg-red-500/10 border-red-500/30 hover:border-red-500/50'
                }`}
                title={isCameraOn ? 'Turn off camera' : 'Turn on camera'}
              >
                {isCameraOn ? (
                  <Video className={`w-4 h-4 transition-colors ${isCameraOn ? 'text-gray-300 group-hover/btn:text-blue-400' : 'text-red-400'}`} />
                ) : (
                  <VideoOff className="w-4 h-4 text-red-400" />
                )}
              </motion.button>

              {/* Source Indicator - Shows if additional sources exist */}
              {sources.length > 0 && (
                <motion.div
                  whileHover={{ scale: 1.05 }}
                  className="relative px-2 py-1 bg-opus-purple-500/10 border border-opus-purple-500/30 rounded-lg flex items-center gap-1.5"
                  title={`${sources.length} additional source${sources.length > 1 ? 's' : ''}`}
                >
                  <Monitor className="w-3.5 h-3.5 text-opus-purple-300" />
                  <span className="text-xs font-bold text-opus-purple-300">
                    {sources.length}
                  </span>
                </motion.div>
              )}

              {/* Spacer to push expand to the right */}
              <div className="flex-1" />

              {/* Expand Arrow - Minimal */}
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={onToggleExpand}
                className="relative w-9 h-9 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 hover:border-opus-purple-500/30 flex items-center justify-center transition-all cursor-pointer"
                title={isExpanded ? "Collapse sources" : "Expand sources"}
              >
                <motion.div
                  animate={{ rotate: isExpanded ? 180 : 0 }}
                  transition={{ duration: 0.3 }}
                >
                  <ChevronDown className="w-4 h-4 text-gray-300" />
                </motion.div>
              </motion.button>
            </div>
          </div>
        </div>

      {/* Expanded Sources List */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="border-t border-white/10 overflow-hidden"
          >
            <div className="p-5 bg-gradient-to-b from-[#16182a]/95 to-[#0f1117]/95 space-y-4">
              {sources.length === 0 ? (
                <div className="text-center py-8 px-4 bg-white/5 border border-white/10 rounded-xl">
                  <p className="text-gray-400 text-sm font-medium">No additional sources</p>
                  <p className="text-gray-500 text-xs mt-1">Add external sources to enhance your stream</p>
                </div>
              ) : (
                sources.map((source) => {
                  const isEditing = editingSourceId === source.id;
                  const sourceHasAudio = hasAudio(source);

                  return (
                    <div
                      key={source.id}
                      className="bg-white/[0.02] border border-white/10 rounded-xl p-3 hover:border-white/20 transition-all group"
                    >
                      <div className="flex items-start gap-3">
                        {/* Source Icon - Cleaner */}
                        <div className={`w-12 h-12 rounded-lg flex items-center justify-center border flex-shrink-0 ${getSourceBgColor(source.type)}`}>
                          {getSourceIcon(source.type)}
                        </div>

                        {/* Source Info + Controls */}
                        <div className="flex-1 min-w-0">
                          {/* Name / Edit Input */}
                          {isEditing ? (
                            <div className="flex items-center gap-2 mb-2" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="text"
                                value={editingName}
                                onChange={(e) => setEditingName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveEdit();
                                  if (e.key === 'Escape') handleCancelEdit();
                                }}
                                className="flex-1 px-2 py-1 bg-white/10 border border-white/20 rounded text-white text-sm focus:outline-none focus:border-opus-purple-600"
                                autoFocus
                              />
                              <button
                                onClick={handleSaveEdit}
                                className="w-7 h-7 flex items-center justify-center text-green-400 hover:text-green-300 hover:bg-green-400/10 rounded-lg"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                              <button
                                onClick={handleCancelEdit}
                                className="w-7 h-7 flex items-center justify-center text-red-400 hover:text-red-300 hover:bg-red-400/10 rounded-lg"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="space-y-2">
                                {/* Row 1: Name Only */}
                                <div className={`text-sm font-bold ${source.visible ? 'text-white' : 'text-gray-400'}`}>
                                  {source.name}
                                </div>

                                {/* Row 2: Action Buttons */}
                                <div className="flex items-center gap-1">
                                    {/* Rename - Don't show for main stream */}
                                    {onRenameSource && !source.id.includes('-main') && (
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleStartEdit(source);
                                        }}
                                        className="w-7 h-7 flex items-center justify-center text-gray-400 hover:text-gray-300 bg-white/5 hover:bg-white/10 border border-white/10 hover:border-white/20 rounded-lg transition-all"
                                        title="Rename"
                                      >
                                        <Edit2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}

                                    {/* Visibility Toggle - Don't show for main stream */}
                                    {onToggleSourceVisibility && !source.id.includes('-main') && (
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onToggleSourceVisibility(source.id);
                                        }}
                                        className="w-7 h-7 flex items-center justify-center text-gray-400 hover:text-gray-300 bg-white/5 hover:bg-white/10 border border-white/10 hover:border-white/20 rounded-lg transition-all"
                                        title={source.visible ? 'Hide source' : 'Show source'}
                                      >
                                        {source.visible ? (
                                          <Eye className="w-3.5 h-3.5" />
                                        ) : (
                                          <EyeOff className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    )}

                                    {/* Remove - Don't show for main stream */}
                                    {onRemoveSource && !source.id.includes('-main') && (
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (confirm(`Remove "${source.name}"? The stream will be stopped.`)) {
                                            onRemoveSource(source.id);
                                          }
                                        }}
                                        className="w-7 h-7 flex items-center justify-center text-gray-400 hover:text-red-400 bg-white/5 hover:bg-red-500/10 border border-white/10 hover:border-red-500/30 rounded-lg transition-all"
                                        title="Remove"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>

                                {/* Row 3: Badges */}
                                <div className="flex items-center gap-2 flex-wrap">
                                  {/* Type badge */}
                                  <span className="px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide rounded-md bg-white/5 border border-white/10 text-gray-400">
                                    {source.type === 'screen' ? 'Screen' : source.type}
                                  </span>

                                  {/* Live indicator */}
                                  {source.stream && (
                                    <div className="flex items-center gap-1 px-2 py-0.5 bg-green-500/15 border border-green-500/30 rounded-md">
                                      <div className="w-1 h-1 bg-green-500 rounded-full animate-pulse" />
                                      <span className="text-[9px] font-bold text-green-400 uppercase tracking-wide">Live</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Audio Controls (if source has audio) - Full Width */}
                      {sourceHasAudio && (
                        <SourceAudioControls
                          source={source}
                          onVolumeChange={(volume) => onVolumeChange?.(source.id, volume)}
                          onToggleMute={() => onToggleMute?.(source.id)}
                          advancedSettings={advancedAudioSettings?.get(source.id)}
                          onAdvancedSettingsChange={(settings) => onAdvancedAudioChange?.(source.id, settings)}
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      </div>
    </div>
  );
}
