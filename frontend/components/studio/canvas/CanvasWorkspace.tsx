'use client';

import { useCanvas } from '@/contexts/CanvasContext';
import DraggableVideoBlock from './DraggableVideoBlock';

export default function CanvasWorkspace() {
  const { blocks, selectBlock, showGrid, gridSize, frames, activeFrameId, editingFrameId } = useCanvas();

  const activeFrame = frames.find(f => f.id === activeFrameId);
  const editingFrame = frames.find(f => f.id === editingFrameId);

  return (
    <div
      className="flex-1 relative overflow-hidden"
      onClick={(e) => {
        // Deselect when clicking canvas background
        if (e.target === e.currentTarget) {
          selectBlock(null);
        }
      }}
      style={{
        backgroundImage: showGrid
          ? `
            linear-gradient(rgba(139, 92, 246, 0.05) 1px, transparent 1px),
            linear-gradient(90deg, rgba(139, 92, 246, 0.05) 1px, transparent 1px)
          `
          : 'none',
        backgroundSize: showGrid ? `${gridSize}px ${gridSize}px` : 'auto',
      }}
    >
      {/* Canvas Info Overlay */}
      <div className="absolute top-4 left-4 bg-black/50 backdrop-blur-md px-4 py-2 rounded-lg text-white text-xs font-mono pointer-events-none z-50">
        {editingFrame && (
          <div className="mb-2">
            <div className="font-bold text-opus-purple-300 mb-1">
              Editing: {editingFrame.name}
            </div>
            {activeFrame && activeFrameId !== editingFrameId && (
              <div className="text-green-400 text-[10px]">
                LIVE: {activeFrame.name}
              </div>
            )}
            {activeFrameId === editingFrameId && (
              <div className="text-green-400 text-[10px] flex items-center gap-1">
                <div className="w-1.5 h-1.5 bg-green-400 rounded-full animate-pulse"></div>
                This frame is LIVE
              </div>
            )}
          </div>
        )}
        <div>Blocks: {blocks.length}</div>
        <div>Grid: {showGrid ? `${gridSize}px` : 'Off'}</div>
      </div>

      {/* Render all video blocks */}
      {blocks.map((block) => (
        <DraggableVideoBlock key={block.id} block={block} />
      ))}

      {/* Empty state */}
      {blocks.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-center">
            <div className="w-32 h-32 mx-auto mb-6 bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 rounded-full flex items-center justify-center border-2 border-opus-purple-600/30 border-dashed">
              <svg className="w-16 h-16 text-opus-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
            </div>
            <h3 className="text-white text-xl font-bold mb-2">Canvas is Empty</h3>
            <p className="text-gray-400 text-sm max-w-md">
              Add video blocks from the sidebar to start building your layout.
              <br />
              Drag, resize, and customize each block to create your perfect setup.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
