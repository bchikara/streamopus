'use client';

import React, { useState, useRef, useEffect } from 'react';
import { MoreVertical, Sparkles, Film, Globe, FolderInput, Edit2, Type, Trash2, Share2, FileText } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import RecordingShareModal from '../modals/RecordingShareModal';
import MoveToProjectModal from '../modals/MoveToProjectModal';

interface RecordingDropdownMenuProps {
  recordingId: string;
  recordingName: string;
  currentProjectId: string;
  onEdit: () => void;
  onDelete: () => void;
  onRename?: (newName: string) => void;
  onMoveToProject?: (projectId: string) => void;
  onCreateMagicClips?: () => void;
  onCreateMagicEpisode?: () => void;
  onAITranslate?: () => void;
  onGenerateTranscript?: () => void;
  hasReadyAudioTrack?: boolean;
  transcriptStatus?: 'pending' | 'processing' | 'completed' | 'error';
  hasTranscript?: boolean;
}

export default function RecordingDropdownMenu({
  recordingId,
  recordingName,
  currentProjectId,
  onEdit,
  onDelete,
  onRename,
  onMoveToProject,
  onCreateMagicClips,
  onCreateMagicEpisode,
  onAITranslate,
  onGenerateTranscript,
  hasReadyAudioTrack = true, // Default to true to maintain backward compatibility
  transcriptStatus,
  hasTranscript = false,
}: RecordingDropdownMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const menuItems = [
    {
      icon: Share2,
      label: 'Share',
      onClick: () => {
        setShareModalOpen(true);
        setIsOpen(false);
      },
      color: 'text-blue-400',
    },
    {
      icon: Sparkles,
      label: 'Create Magic Clips',
      onClick: () => {
        onCreateMagicClips?.();
        setIsOpen(false);
      },
      color: 'text-purple-400',
    },
    {
      icon: Film,
      label: 'Create Magic Episode',
      onClick: () => {
        onCreateMagicEpisode?.();
        setIsOpen(false);
      },
      color: 'text-blue-400',
    },
    {
      icon: Globe,
      label: 'AI Translate',
      onClick: () => {
        onAITranslate?.();
        setIsOpen(false);
      },
      color: 'text-green-400',
    },
    {
      icon: FolderInput,
      label: 'Move to project',
      onClick: () => {
        setMoveModalOpen(true);
        setIsOpen(false);
      },
      color: 'text-yellow-400',
    },
    {
      icon: Edit2,
      label: 'Edit',
      onClick: () => {
        onEdit();
        setIsOpen(false);
      },
      color: 'text-cyan-400',
    },
    {
      icon: Type,
      label: 'Rename',
      onClick: () => {
        onRename?.('');
        setIsOpen(false);
      },
      color: 'text-orange-400',
    },
    {
      icon: FileText,
      label: (transcriptStatus === 'completed' || hasTranscript)
        ? 'View Transcript'
        : (transcriptStatus === 'processing')
          ? 'Watch Progress'
          : 'Generate Transcript',
      onClick: () => {
        onGenerateTranscript?.();
        setIsOpen(false);
      },
      color: 'text-indigo-400',
    },
    {
      icon: Trash2,
      label: 'Remove',
      onClick: () => {
        onDelete();
        setIsOpen(false);
      },
      color: 'text-red-400',
      divider: true,
    },
  ];

  return (
    <>
      <div className="relative" ref={dropdownRef}>
        {/* Three-dot Button */}
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 transition-colors"
        >
          <MoreVertical className="w-4 h-4 text-gray-400" />
        </button>

        {/* Dropdown Menu */}
        <AnimatePresence>
          {isOpen && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: -10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -10 }}
              transition={{ duration: 0.15 }}
              className="absolute right-0 top-10 z-50 min-w-[220px]"
            >
              <div className="bg-gray-900/95 backdrop-blur-xl border border-white/10 rounded-xl shadow-2xl overflow-hidden">
                {menuItems.filter(item => {
                  // Filter out "Generate Transcript" if no ready audio track
                  if (item.label === 'Generate Transcript' && !hasReadyAudioTrack) {
                    return false;
                  }
                  return true;
                }).map((item, index) => {
                  const Icon = item.icon;
                  return (
                    <React.Fragment key={item.label}>
                      {item.divider && (
                        <div className="h-px bg-white/10 my-1" />
                      )}
                      <button
                        onClick={item.onClick}
                        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors text-left group"
                      >
                        <Icon className={`w-4 h-4 ${item.color} group-hover:scale-110 transition-transform`} />
                        <span className="text-white text-sm font-medium">
                          {item.label}
                        </span>
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Share Modal */}
      <RecordingShareModal
        isOpen={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        recordingId={recordingId}
        recordingName={recordingName}
      />

      {/* Move to Project Modal */}
      <MoveToProjectModal
        isOpen={moveModalOpen}
        onClose={() => setMoveModalOpen(false)}
        recordingId={recordingId}
        recordingName={recordingName}
        currentProjectId={currentProjectId}
        onMoveToProject={(projectId) => {
          onMoveToProject?.(projectId);
          setMoveModalOpen(false);
        }}
      />
    </>
  );
}
