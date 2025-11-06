'use client';

import React from 'react';
import { Scissors, Copy, Trash2, Volume2, Type, Save } from 'lucide-react';

interface EditorToolbarProps {
  onCut?: () => void;
  onCopy?: () => void;
  onDelete?: () => void;
  onAddVoiceover?: () => void;
  onAddText?: () => void;
  onSave?: () => void;
  zoom?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  selectedTracks?: string[];
}

export default function EditorToolbar({
  onCut,
  onCopy,
  onDelete,
  onAddVoiceover,
  onAddText,
  onSave,
}: EditorToolbarProps) {
  return (
    <div className="h-16 bg-gray-900 border-b border-white/10 px-4 flex items-center gap-2">
      {/* Edit Tools */}
      <div className="flex items-center gap-1 pr-2 border-r border-white/10">
        <button
          onClick={onCut}
          className="p-2 hover:bg-white/10 rounded-lg transition-colors text-white"
          title="Cut"
        >
          <Scissors className="w-5 h-5" />
        </button>
        <button
          onClick={onCopy}
          className="p-2 hover:bg-white/10 rounded-lg transition-colors text-white"
          title="Copy"
        >
          <Copy className="w-5 h-5" />
        </button>
        <button
          onClick={onDelete}
          className="p-2 hover:bg-white/10 rounded-lg transition-colors text-white"
          title="Delete"
        >
          <Trash2 className="w-5 h-5" />
        </button>
      </div>

      {/* Add Tools */}
      <div className="flex items-center gap-1 pr-2 border-r border-white/10">
        <button
          onClick={onAddVoiceover}
          className="p-2 hover:bg-white/10 rounded-lg transition-colors text-white"
          title="Add Voiceover"
        >
          <Volume2 className="w-5 h-5" />
        </button>
        <button
          onClick={onAddText}
          className="p-2 hover:bg-white/10 rounded-lg transition-colors text-white"
          title="Add Text"
        >
          <Type className="w-5 h-5" />
        </button>
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Save Button */}
      <button
        onClick={onSave}
        className="px-4 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white rounded-lg flex items-center gap-2 transition-colors"
      >
        <Save className="w-4 h-4" />
        Save Changes
      </button>
    </div>
  );
}
