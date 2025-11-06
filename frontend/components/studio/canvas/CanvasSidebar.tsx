'use client';

import { useState } from 'react';
import { useCanvas } from '@/contexts/CanvasContext';
import { BlockType } from '@/types/canvas';
import { Eye, EyeOff, Lock, Unlock, Trash2, Plus, Grid3x3, Save, Upload, Palette, Video, Image, Type, Smile, Tag, Music, Award, Timer, BarChart3 } from 'lucide-react';

export default function CanvasSidebar() {
  const {
    blocks,
    selectedBlockId,
    addBlock,
    updateBlock,
    deleteBlock,
    selectBlock,
    toggleVisibility,
    toggleLock,
    bringToFront,
    clearCanvas,
    saveLayout,
    loadLayout,
    snapToGrid,
    setSnapToGrid,
    snapToBlocks,
    setSnapToBlocks,
    showGrid,
    setShowGrid,
    gridSize,
    setGridSize,
    frames,
    activeFrameId,
    editingFrameId,
    updateCurrentFrame,
  } = useCanvas();

  const [newBlockName, setNewBlockName] = useState('');
  const [selectedBlockType, setSelectedBlockType] = useState<BlockType>('video');

  // Get current editing frame name
  const editingFrame = frames.find(f => f.id === editingFrameId);

  const blockTypes = [
    { type: 'video' as BlockType, icon: Video, label: 'Video', emoji: '📹' },
    { type: 'image' as BlockType, icon: Image, label: 'Image', emoji: '🖼️' },
    { type: 'text' as BlockType, icon: Type, label: 'Text', emoji: '📝' },
    { type: 'sticker' as BlockType, icon: Smile, label: 'Sticker', emoji: '😀' },
    { type: 'banner' as BlockType, icon: Tag, label: 'Banner', emoji: '🏷️' },
    { type: 'music' as BlockType, icon: Music, label: 'Music', emoji: '🎵' },
    { type: 'logo' as BlockType, icon: Award, label: 'Logo', emoji: '💧' },
    { type: 'timer' as BlockType, icon: Timer, label: 'Timer', emoji: '⏱️' },
    { type: 'lower-third' as BlockType, icon: BarChart3, label: 'Lower Third', emoji: '📊' },
  ];

  const handleAddBlock = () => {
    const typeLabel = blockTypes.find(t => t.type === selectedBlockType)?.label || 'Block';
    const name = newBlockName.trim() || `${typeLabel} ${blocks.length + 1}`;

    addBlock({
      name,
      type: selectedBlockType,
      x: 100 + blocks.length * 20,
      y: 100 + blocks.length * 20,
      width: selectedBlockType === 'sticker' ? 150 : selectedBlockType === 'banner' ? 600 : 320,
      height: selectedBlockType === 'sticker' ? 150 : selectedBlockType === 'banner' ? 100 : 240,
      shape: 'rounded',
      visible: true,
      locked: false,
      color: '', // Will be auto-assigned
      // Type-specific defaults
      ...(selectedBlockType === 'text' && { text: 'Enter text...', fontSize: 24, fontColor: '#ffffff' }),
      ...(selectedBlockType === 'sticker' && { stickerEmoji: '😀' }),
      ...(selectedBlockType === 'banner' && { text: 'Banner Text', backgroundColor: 'rgba(139, 92, 246, 0.9)' }),
    });
    setNewBlockName('');
  };

  return (
    <div className="w-80 bg-[#1a1d2e]/95 backdrop-blur-xl border-l border-white/10 flex flex-col overflow-hidden">
      {/* Sidebar Header */}
      <div className="p-4 border-b border-white/10">
        <h2 className="text-white font-bold text-lg flex items-center gap-2">
          <Palette className="w-5 h-5 text-opus-purple-400" />
          Block Controls
        </h2>
        {editingFrame && (
          <div className="mt-2 px-2 py-1 bg-opus-purple-600/20 rounded-lg border border-opus-purple-600/30">
            <p className="text-opus-purple-300 text-xs font-semibold">
              Editing: {editingFrame.name}
            </p>
          </div>
        )}
        <p className="text-gray-400 text-xs mt-1">
          Add and manage blocks in current frame
        </p>
      </div>

      {/* Add New Block Section */}
      <div className="p-4 border-b border-white/10 bg-white/5">
        <label className="text-white text-sm font-semibold mb-2 block">
          Add Block
        </label>

        {/* Block Type Selector */}
        <div className="mb-3 grid grid-cols-3 gap-1">
          {blockTypes.map((blockType) => (
            <button
              key={blockType.type}
              onClick={() => setSelectedBlockType(blockType.type)}
              className={`p-2 rounded-lg transition-all flex flex-col items-center justify-center gap-1 ${
                selectedBlockType === blockType.type
                  ? 'bg-opus-purple-600 text-white ring-2 ring-opus-purple-400'
                  : 'bg-white/5 text-gray-400 hover:bg-white/10'
              }`}
              title={blockType.label}
            >
              <blockType.icon className="w-4 h-4" />
              <span className="text-[10px] font-medium">{blockType.label}</span>
            </button>
          ))}
        </div>

        {/* Block Name Input */}
        <div className="flex gap-2">
          <input
            type="text"
            placeholder={`${blockTypes.find(t => t.type === selectedBlockType)?.label || 'Block'} name...`}
            value={newBlockName}
            onChange={(e) => setNewBlockName(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && handleAddBlock()}
            className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white text-sm placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-opus-purple-500"
          />
          <button
            onClick={handleAddBlock}
            className="px-4 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white rounded-lg transition-colors flex items-center gap-2 font-semibold"
          >
            <Plus className="w-4 h-4" />
            Add
          </button>
        </div>
      </div>

      {/* Canvas Settings */}
      <div className="p-4 border-b border-white/10 space-y-3">
        <h3 className="text-white text-sm font-semibold mb-2">Settings</h3>

        {/* Show Grid Toggle */}
        <label className="flex items-center justify-between cursor-pointer group">
          <span className="text-gray-300 text-sm group-hover:text-white transition-colors">Show Grid</span>
          <div
            onClick={() => setShowGrid(!showGrid)}
            className={`relative w-11 h-6 rounded-full transition-colors ${
              showGrid ? 'bg-opus-purple-600' : 'bg-gray-600'
            }`}
          >
            <div
              className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform ${
                showGrid ? 'translate-x-5' : 'translate-x-0'
              }`}
            ></div>
          </div>
        </label>

        {/* Snap to Grid Toggle */}
        <label className="flex items-center justify-between cursor-pointer group">
          <span className="text-gray-300 text-sm group-hover:text-white transition-colors">Snap to Grid</span>
          <div
            onClick={() => setSnapToGrid(!snapToGrid)}
            className={`relative w-11 h-6 rounded-full transition-colors ${
              snapToGrid ? 'bg-opus-purple-600' : 'bg-gray-600'
            }`}
          >
            <div
              className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform ${
                snapToGrid ? 'translate-x-5' : 'translate-x-0'
              }`}
            ></div>
          </div>
        </label>

        {/* Snap to Blocks Toggle */}
        <label className="flex items-center justify-between cursor-pointer group">
          <span className="text-gray-300 text-sm group-hover:text-white transition-colors">Snap to Blocks</span>
          <div
            onClick={() => setSnapToBlocks(!snapToBlocks)}
            className={`relative w-11 h-6 rounded-full transition-colors ${
              snapToBlocks ? 'bg-opus-purple-600' : 'bg-gray-600'
            }`}
          >
            <div
              className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform ${
                snapToBlocks ? 'translate-x-5' : 'translate-x-0'
              }`}
            ></div>
          </div>
        </label>

        {/* Grid Size */}
        <div>
          <label className="text-gray-300 text-sm block mb-1">Grid Size: {gridSize}px</label>
          <input
            type="range"
            min="10"
            max="50"
            step="5"
            value={gridSize}
            onChange={(e) => setGridSize(parseInt(e.target.value))}
            className="w-full h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-opus-purple-600"
          />
        </div>
      </div>

      {/* Selected Block Properties */}
      {selectedBlockId && blocks.find(b => b.id === selectedBlockId) && (
        <div className="p-4 border-b border-white/10 bg-opus-purple-600/10">
          {(() => {
            const selectedBlock = blocks.find(b => b.id === selectedBlockId)!;
            return (
              <>
                <h3 className="text-white text-sm font-semibold mb-3">Block Timer</h3>

                {/* Timer Toggle */}
                <label className="flex items-center justify-between cursor-pointer group mb-3">
                  <span className="text-gray-300 text-sm group-hover:text-white transition-colors">Enable Timer</span>
                  <div
                    onClick={() => updateBlock(selectedBlock.id, { timerEnabled: !selectedBlock.timerEnabled })}
                    className={`relative w-11 h-6 rounded-full transition-colors ${
                      selectedBlock.timerEnabled ? 'bg-opus-purple-600' : 'bg-gray-600'
                    }`}
                  >
                    <div
                      className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform ${
                        selectedBlock.timerEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    ></div>
                  </div>
                </label>

                {/* Timer Duration */}
                {selectedBlock.timerEnabled && (
                  <div>
                    <label className="text-gray-300 text-sm block mb-1">
                      Auto-hide after: {selectedBlock.timerDuration || 5}s
                    </label>
                    <input
                      type="range"
                      min="3"
                      max="60"
                      step="1"
                      value={selectedBlock.timerDuration || 5}
                      onChange={(e) => updateBlock(selectedBlock.id, { timerDuration: parseInt(e.target.value) })}
                      className="w-full h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-opus-purple-600"
                    />
                    <div className="flex justify-between text-xs text-gray-500 mt-1">
                      <span>3s</span>
                      <span>60s</span>
                    </div>
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}

      {/* Blocks List */}
      <div className="flex-1 overflow-y-auto p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-white text-sm font-semibold">
            Blocks ({blocks.length})
          </h3>
          {blocks.length > 0 && (
            <button
              onClick={clearCanvas}
              className="text-red-400 hover:text-red-300 text-xs flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              Clear All
            </button>
          )}
        </div>

        {blocks.length === 0 ? (
          <div className="text-center py-8">
            <div className="w-16 h-16 mx-auto mb-3 bg-white/5 rounded-full flex items-center justify-center">
              <Plus className="w-8 h-8 text-gray-500" />
            </div>
            <p className="text-gray-400 text-sm">No blocks yet</p>
            <p className="text-gray-500 text-xs mt-1">Add a block to get started</p>
          </div>
        ) : (
          <div className="space-y-2">
            {blocks
              .slice()
              .sort((a, b) => b.zIndex - a.zIndex)
              .map((block) => (
                <div
                  key={block.id}
                  onClick={() => {
                    selectBlock(block.id);
                    bringToFront(block.id);
                  }}
                  className={`
                    p-3 rounded-lg cursor-pointer transition-all group
                    ${
                      selectedBlockId === block.id
                        ? 'bg-opus-purple-600/20 ring-2 ring-opus-purple-500'
                        : 'bg-white/5 hover:bg-white/10'
                    }
                  `}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <div
                        className="w-3 h-3 rounded-full flex-shrink-0"
                        style={{ background: block.color }}
                      ></div>
                      <span className="text-white text-sm font-medium truncate">
                        {block.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleVisibility(block.id);
                        }}
                        className="p-1 hover:bg-white/10 rounded transition-colors"
                        title={block.visible ? 'Hide' : 'Show'}
                      >
                        {block.visible ? (
                          <Eye className="w-4 h-4 text-gray-400" />
                        ) : (
                          <EyeOff className="w-4 h-4 text-gray-600" />
                        )}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleLock(block.id);
                        }}
                        className="p-1 hover:bg-white/10 rounded transition-colors"
                        title={block.locked ? 'Unlock' : 'Lock'}
                      >
                        {block.locked ? (
                          <Lock className="w-4 h-4 text-yellow-400" />
                        ) : (
                          <Unlock className="w-4 h-4 text-gray-400" />
                        )}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteBlock(block.id);
                        }}
                        className="p-1 hover:bg-red-500/20 rounded transition-colors"
                        title="Delete"
                      >
                        <Trash2 className="w-4 h-4 text-red-400" />
                      </button>
                    </div>
                  </div>
                  <div className="text-xs text-gray-400 space-y-0.5">
                    <div>Position: ({Math.round(block.x)}, {Math.round(block.y)})</div>
                    <div>Size: {Math.round(block.width)} × {Math.round(block.height)}</div>
                    <div className="flex items-center gap-2">
                      <span>Shape: {block.shape}</span>
                      <span>•</span>
                      <span>Z: {block.zIndex}</span>
                    </div>
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>

      {/* Bottom Actions */}
      <div className="p-4 border-t border-white/10 space-y-2">
        <button
          onClick={updateCurrentFrame}
          className="w-full px-4 py-2.5 bg-opus-purple-600 hover:bg-opus-purple-700 text-white rounded-lg transition-colors flex items-center justify-center gap-2 font-semibold"
        >
          <Save className="w-4 h-4" />
          Save to Current Frame
        </button>
        <div className="text-xs text-gray-400 text-center pt-2 border-t border-white/5">
          Changes auto-save when switching frames
        </div>
      </div>
    </div>
  );
}
