'use client';

import { useState } from 'react';
import { useCanvas } from '@/contexts/CanvasContext';
import FramePreview from './FramePreview';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import {
  Layers,
  Plus,
  Play,
  Copy,
  Trash2,
  Edit2,
  Check,
  X,
  LayoutGrid,
  Lightbulb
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
  const { confirm, dialog } = useConfirm();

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
    <div className="w-80 bg-cue-surface/95 backdrop-blur-xl border-r border-white/[0.08] flex flex-col overflow-hidden">
      {dialog}
      {/* Header */}
      <div className="p-4 border-b border-white/[0.08]">
        <h2 className="text-cue-text font-bold text-lg flex items-center gap-2">
          <Layers className="w-5 h-5 text-cue-lime" />
          Frame Manager
        </h2>
        <p className="text-cue-muted text-xs mt-1">
          Create and manage multiple layout frames
        </p>
      </div>

      {/* Create New Frame */}
      <div className="p-4 border-b border-white/[0.08] bg-white/5">
        <label className="text-cue-text text-sm font-semibold mb-2 block">
          Create New Frame
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Frame name..."
            value={newFrameName}
            onChange={(e) => setNewFrameName(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && handleCreateFrame()}
            className="flex-1 bg-white/5 border border-white/[0.08] rounded-cue px-3 py-2 text-cue-text text-sm placeholder-cue-faint focus:outline-none focus:ring-2 focus:ring-cue-lime"
          />
          <button
            onClick={handleCreateFrame}
            className="px-4 py-2 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg rounded-cue transition-colors flex items-center gap-2 font-semibold"
          >
            <Plus className="w-4 h-4" />
            Add
          </button>
        </div>
      </div>

      {/* Frames List */}
      <div className="flex-1 overflow-y-auto p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-cue-text text-sm font-semibold">
            Frames ({frames.length})
          </h3>
        </div>

        {frames.length === 0 ? (
          <div className="text-center py-8">
            <div className="w-16 h-16 mx-auto mb-3 bg-white/5 rounded-full flex items-center justify-center">
              <LayoutGrid className="w-8 h-8 text-cue-faint" />
            </div>
            <p className="text-cue-muted text-sm">No frames yet</p>
            <p className="text-cue-faint text-xs mt-1">Create your first frame above</p>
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
                    relative p-3 rounded-cue transition-all group
                    ${
                      isActive
                        ? 'bg-cue-lime/15 ring-2 ring-cue-lime'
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
                          className="flex-1 bg-white/10 border border-white/[0.08] rounded px-2 py-1 text-cue-text text-sm focus:outline-none focus:ring-2 focus:ring-cue-lime"
                          autoFocus
                        />
                        <button
                          onClick={saveEdit}
                          className="p-1 hover:bg-cue-success/20 rounded transition-colors"
                        >
                          <Check className="w-4 h-4 text-cue-success" />
                        </button>
                        <button
                          onClick={cancelEdit}
                          className="p-1 hover:bg-cue-danger/20 rounded transition-colors"
                        >
                          <X className="w-4 h-4 text-cue-danger" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <h4 className="text-cue-text font-semibold text-sm flex-1">
                          {frame.name}
                        </h4>
                        {isActive && (
                          <span className="text-xs bg-cue-success/20 text-cue-success px-2 py-0.5 rounded-full">
                            Active
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Frame Info */}
                  <div className="text-xs text-cue-muted mb-3">
                    <div>Blocks: {frame.blocks.length}</div>
                    <div>Updated: {new Date(frame.updatedAt).toLocaleTimeString()}</div>
                  </div>

                  {/* Action Buttons */}
                  <div className="space-y-2">
                    {/* Main Action Buttons */}
                    <div className="flex items-center gap-2">
                      {isActive ? (
                        <div className="flex-1 px-3 py-2 bg-cue-success/20 border border-cue-success/50 text-cue-success text-xs rounded flex items-center justify-center gap-2 font-semibold">
                          <div className="w-2 h-2 bg-cue-success rounded-full animate-pulse"></div>
                          LIVE - Currently Streaming
                        </div>
                      ) : (
                        <>
                          <button
                            onClick={() => switchFrame(frame.id)}
                            className="flex-1 px-3 py-2 bg-cue-success hover:bg-cue-success/90 text-cue-bg text-xs rounded transition-colors flex items-center justify-center gap-1 font-semibold"
                            title="Set as LIVE frame for streaming"
                          >
                            <Play className="w-3 h-3" />
                            Go LIVE
                          </button>
                          <button
                            onClick={() => editFrame(frame.id)}
                            className="flex-1 px-3 py-2 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg text-xs rounded transition-colors flex items-center justify-center gap-1 font-semibold"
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
                        <Edit2 className="w-3.5 h-3.5 text-cue-muted" />
                      </button>

                      <button
                        onClick={() => duplicateFrame(frame.id)}
                        className="p-1.5 hover:bg-white/10 rounded transition-colors"
                        title="Duplicate frame"
                      >
                        <Copy className="w-3.5 h-3.5 text-cue-muted" />
                      </button>

                      {frames.length > 1 && (
                        <button
                          onClick={async () => {
                            const ok = await confirm({
                              title: `Delete “${frame.name}”?`,
                              body: 'This layout is removed from the session. Other frames are unaffected.',
                              confirmLabel: 'Delete',
                            });
                            if (ok) deleteFrame(frame.id);
                          }}
                          className="p-1.5 hover:bg-cue-danger/20 rounded transition-colors"
                          title="Delete frame"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-cue-danger" />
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
      <div className="p-4 border-t border-white/[0.08] bg-white/5">
        <div className="flex items-start gap-2 text-xs text-cue-muted">
          <Lightbulb className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-cue-lime" />
          <span>
            <span className="font-semibold">Tip:</span> Create different frames for various scenarios
            (Interview, Panel, Presentation, etc.)
          </span>
        </div>
      </div>
    </div>
  );
}
