'use client';

import { useState } from 'react';
import { useCanvas } from '@/contexts/CanvasContext';
import FramePreview from './FramePreview';
import {
  Layers,
  Plus,
  Play,
  Copy,
  Trash2,
  Edit2,
  Check,
  X,
  LayoutGrid
} from 'lucide-react';

export default function FrameManager() {
  const {
    frames,
    activeFrameId,
    createFrame,
    switchFrame,
    editFrame,
    deleteFrame,
    renameFrame,
    duplicateFrame,
  } = useCanvas();

  const [newFrameName, setNewFrameName] = useState('');
  const [editingFrameId, setEditingFrameId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const handleCreateFrame = () => {
    const name = newFrameName.trim() || `Frame ${frames.length + 1}`;
    createFrame(name);
    setNewFrameName('');
  };

  const startEditing = (frameId: string, currentName: string) => {
    setEditingFrameId(frameId);
    setEditingName(currentName);
  };

  const saveEdit = () => {
    if (editingFrameId && editingName.trim()) {
      renameFrame(editingFrameId, editingName.trim());
    }
    setEditingFrameId(null);
    setEditingName('');
  };

  const cancelEdit = () => {
    setEditingFrameId(null);
    setEditingName('');
  };

  return (
    <div className="w-80 bg-[#1a1d2e]/95 backdrop-blur-xl border-r border-white/10 flex flex-col overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-white/10">
        <h2 className="text-white font-bold text-lg flex items-center gap-2">
          <Layers className="w-5 h-5 text-opus-purple-400" />
          Frame Manager
        </h2>
        <p className="text-gray-400 text-xs mt-1">
          Create and manage multiple layout frames
        </p>
      </div>

      {/* Create New Frame */}
      <div className="p-4 border-b border-white/10 bg-white/5">
        <label className="text-white text-sm font-semibold mb-2 block">
          Create New Frame
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Frame name..."
            value={newFrameName}
            onChange={(e) => setNewFrameName(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && handleCreateFrame()}
            className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white text-sm placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-opus-purple-500"
          />
          <button
            onClick={handleCreateFrame}
            className="px-4 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white rounded-lg transition-colors flex items-center gap-2 font-semibold"
          >
            <Plus className="w-4 h-4" />
            Add
          </button>
        </div>
      </div>

      {/* Frames List */}
      <div className="flex-1 overflow-y-auto p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-white text-sm font-semibold">
            Frames ({frames.length})
          </h3>
        </div>

        {frames.length === 0 ? (
          <div className="text-center py-8">
            <div className="w-16 h-16 mx-auto mb-3 bg-white/5 rounded-full flex items-center justify-center">
              <LayoutGrid className="w-8 h-8 text-gray-500" />
            </div>
            <p className="text-gray-400 text-sm">No frames yet</p>
            <p className="text-gray-500 text-xs mt-1">Create your first frame above</p>
          </div>
        ) : (
          <div className="space-y-2">
            {frames.map((frame) => {
              const isActive = frame.id === activeFrameId;
              const isEditing = editingFrameId === frame.id;

              return (
                <div
                  key={frame.id}
                  className={`
                    relative p-3 rounded-lg transition-all group
                    ${
                      isActive
                        ? 'bg-opus-purple-600/20 ring-2 ring-opus-purple-500'
                        : 'bg-white/5 hover:bg-white/10'
                    }
                  `}
                >
                  {/* Frame Preview Thumbnail */}
                  <div className="mb-3">
                    <FramePreview
                      frame={frame}
                      isActive={isActive}
                    />
                  </div>

                  {/* Frame Name */}
                  <div className="mb-2">
                    {isEditing ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyPress={(e) => e.key === 'Enter' && saveEdit()}
                          className="flex-1 bg-white/10 border border-white/20 rounded px-2 py-1 text-white text-sm focus:outline-none focus:ring-2 focus:ring-opus-purple-500"
                          autoFocus
                        />
                        <button
                          onClick={saveEdit}
                          className="p-1 hover:bg-green-500/20 rounded transition-colors"
                        >
                          <Check className="w-4 h-4 text-green-400" />
                        </button>
                        <button
                          onClick={cancelEdit}
                          className="p-1 hover:bg-red-500/20 rounded transition-colors"
                        >
                          <X className="w-4 h-4 text-red-400" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <h4 className="text-white font-semibold text-sm flex-1">
                          {frame.name}
                        </h4>
                        {isActive && (
                          <span className="text-xs bg-green-500/20 text-green-400 px-2 py-0.5 rounded-full">
                            Active
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Frame Info */}
                  <div className="text-xs text-gray-400 mb-3">
                    <div>Blocks: {frame.blocks.length}</div>
                    <div>Updated: {new Date(frame.updatedAt).toLocaleTimeString()}</div>
                  </div>

                  {/* Action Buttons */}
                  <div className="space-y-2">
                    {/* Main Action Buttons */}
                    <div className="flex items-center gap-2">
                      {isActive ? (
                        <div className="flex-1 px-3 py-2 bg-green-600/20 border border-green-500/50 text-green-400 text-xs rounded flex items-center justify-center gap-2 font-semibold">
                          <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></div>
                          LIVE - Currently Streaming
                        </div>
                      ) : (
                        <>
                          <button
                            onClick={() => switchFrame(frame.id)}
                            className="flex-1 px-3 py-2 bg-green-600 hover:bg-green-700 text-white text-xs rounded transition-colors flex items-center justify-center gap-1 font-semibold"
                            title="Set as LIVE frame for streaming"
                          >
                            <Play className="w-3 h-3" />
                            Go LIVE
                          </button>
                          <button
                            onClick={() => editFrame(frame.id)}
                            className="flex-1 px-3 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white text-xs rounded transition-colors flex items-center justify-center gap-1 font-semibold"
                            title="Edit this frame layout without going LIVE"
                          >
                            <Edit2 className="w-3 h-3" />
                            Edit
                          </button>
                        </>
                      )}
                    </div>

                    {/* Secondary Actions */}
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => startEditing(frame.id, frame.name)}
                        className="p-1.5 hover:bg-white/10 rounded transition-colors"
                        title="Rename frame"
                      >
                        <Edit2 className="w-3.5 h-3.5 text-gray-400" />
                      </button>

                      <button
                        onClick={() => duplicateFrame(frame.id)}
                        className="p-1.5 hover:bg-white/10 rounded transition-colors"
                        title="Duplicate frame"
                      >
                        <Copy className="w-3.5 h-3.5 text-gray-400" />
                      </button>

                      {frames.length > 1 && (
                        <button
                          onClick={() => {
                            if (confirm(`Delete frame "${frame.name}"?`)) {
                              deleteFrame(frame.id);
                            }
                          }}
                          className="p-1.5 hover:bg-red-500/20 rounded transition-colors"
                          title="Delete frame"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-red-400" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Info Footer */}
      <div className="p-4 border-t border-white/10 bg-white/5">
        <div className="text-xs text-gray-400">
          💡 <span className="font-semibold">Tip:</span> Create different frames for various scenarios
          (Interview, Panel, Presentation, etc.)
        </div>
      </div>
    </div>
  );
}
