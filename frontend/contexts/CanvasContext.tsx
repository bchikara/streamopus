'use client';

import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { VideoBlock, CanvasState, VideoShape, Frame } from '@/types/canvas';

interface CanvasContextType {
  // Blocks
  blocks: VideoBlock[];
  selectedBlockId: string | null;
  addBlock: (block: Omit<VideoBlock, 'id' | 'zIndex'>) => void;
  updateBlock: (id: string, updates: Partial<VideoBlock>) => void;
  deleteBlock: (id: string) => void;
  selectBlock: (id: string | null) => void;
  bringToFront: (id: string) => void;
  sendToBack: (id: string) => void;
  duplicateBlock: (id: string) => void;
  toggleVisibility: (id: string) => void;
  toggleLock: (id: string) => void;
  changeShape: (id: string, shape: VideoShape) => void;
  clearCanvas: () => void;

  // Frames
  frames: Frame[];
  activeFrameId: string | null; // Which frame is LIVE/streaming
  editingFrameId: string | null; // Which frame is currently loaded for editing
  createFrame: (name: string) => void;
  switchFrame: (frameId: string) => void; // Activate frame as LIVE
  editFrame: (frameId: string) => void; // Load frame for editing without activating
  deleteFrame: (frameId: string) => void;
  renameFrame: (frameId: string, newName: string) => void;
  duplicateFrame: (frameId: string) => void;
  updateCurrentFrame: () => void; // Save current blocks to active frame

  // Legacy (keeping for backward compatibility)
  saveLayout: () => void;
  loadLayout: () => void;

  // Settings
  snapToGrid: boolean;
  setSnapToGrid: (snap: boolean) => void;
  snapToBlocks: boolean;
  setSnapToBlocks: (snap: boolean) => void;
  snapThreshold: number;
  gridSize: number;
  setGridSize: (size: number) => void;
  showGrid: boolean;
  setShowGrid: (show: boolean) => void;
}

const CanvasContext = createContext<CanvasContextType | undefined>(undefined);

const STORAGE_KEY = 'opus_canvas_frames_v2';

// Professional color palette for video blocks
const COLORS = [
  '#8B5CF6', // Purple
  '#EC4899', // Pink
  '#F59E0B', // Amber
  '#10B981', // Green
  '#3B82F6', // Blue
  '#EF4444', // Red
  '#6366F1', // Indigo
  '#14B8A6', // Teal
];

let colorIndex = 0;

export function CanvasProvider({ children }: { children: React.ReactNode }) {
  const [frames, setFrames] = useState<Frame[]>([]);
  const [activeFrameId, setActiveFrameId] = useState<string | null>(null); // LIVE frame
  const [editingFrameId, setEditingFrameId] = useState<string | null>(null); // Currently editing frame
  const [blocks, setBlocks] = useState<VideoBlock[]>([]);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [snapToGrid, setSnapToGrid] = useState(false);
  const [snapToBlocks, setSnapToBlocks] = useState(true); // Enable by default
  const [snapThreshold] = useState(10); // 10px snap distance
  const [gridSize, setGridSize] = useState(20);
  const [showGrid, setShowGrid] = useState(true);

  // Load saved frames on mount
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const data = JSON.parse(saved);
        if (data.frames && data.frames.length > 0) {
          setFrames(data.frames);
          // Set active frame
          const activeFrame = data.frames.find((f: Frame) => f.isActive) || data.frames[0];
          setActiveFrameId(activeFrame.id);
          setEditingFrameId(activeFrame.id); // Start editing the active frame
          setBlocks(activeFrame.blocks || []);
        } else {
          // Create default frame if none exists
          const defaultFrame = createDefaultFrame();
          setFrames([defaultFrame]);
          setActiveFrameId(defaultFrame.id);
          setEditingFrameId(defaultFrame.id);
          setBlocks([]);
        }
      } catch (e) {
        console.error('Failed to load frames:', e);
        const defaultFrame = createDefaultFrame();
        setFrames([defaultFrame]);
        setActiveFrameId(defaultFrame.id);
        setEditingFrameId(defaultFrame.id);
      }
    } else {
      // First time - create default frame
      const defaultFrame = createDefaultFrame();
      setFrames([defaultFrame]);
      setActiveFrameId(defaultFrame.id);
      setEditingFrameId(defaultFrame.id);
    }
  }, []);

  // Helper to create default frame
  const createDefaultFrame = (): Frame => ({
    id: `frame-${Date.now()}`,
    name: 'Frame 1',
    blocks: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    isActive: true,
  });

  // Auto-save frames to localStorage whenever they change
  useEffect(() => {
    if (frames.length > 0) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ frames }));
    }
  }, [frames]);

  const addBlock = useCallback((block: Omit<VideoBlock, 'id' | 'zIndex'>) => {
    const newBlock: VideoBlock = {
      type: 'video', // Default type
      ...block,
      id: `block-${Date.now()}-${Math.random()}`,
      zIndex: blocks.length + 1,
      color: block.color || COLORS[colorIndex++ % COLORS.length],
    };
    setBlocks(prev => [...prev, newBlock]);
    setSelectedBlockId(newBlock.id);
  }, [blocks.length]);

  const updateBlock = useCallback((id: string, updates: Partial<VideoBlock>) => {
    setBlocks(prev =>
      prev.map(block => (block.id === id ? { ...block, ...updates } : block))
    );
  }, []);

  const deleteBlock = useCallback((id: string) => {
    setBlocks(prev => prev.filter(block => block.id !== id));
    if (selectedBlockId === id) {
      setSelectedBlockId(null);
    }
  }, [selectedBlockId]);

  const selectBlock = useCallback((id: string | null) => {
    setSelectedBlockId(id);
  }, []);

  const bringToFront = useCallback((id: string) => {
    setBlocks(prev => {
      const maxZ = Math.max(...prev.map(b => b.zIndex), 0);
      return prev.map(block =>
        block.id === id ? { ...block, zIndex: maxZ + 1 } : block
      );
    });
  }, []);

  const sendToBack = useCallback((id: string) => {
    setBlocks(prev => {
      const minZ = Math.min(...prev.map(b => b.zIndex), 0);
      return prev.map(block =>
        block.id === id ? { ...block, zIndex: minZ - 1 } : block
      );
    });
  }, []);

  const duplicateBlock = useCallback((id: string) => {
    const block = blocks.find(b => b.id === id);
    if (block) {
      const newBlock: VideoBlock = {
        ...block,
        id: `block-${Date.now()}-${Math.random()}`,
        x: block.x + 20,
        y: block.y + 20,
        zIndex: blocks.length + 1,
      };
      setBlocks(prev => [...prev, newBlock]);
      setSelectedBlockId(newBlock.id);
    }
  }, [blocks]);

  const toggleVisibility = useCallback((id: string) => {
    updateBlock(id, { visible: !blocks.find(b => b.id === id)?.visible });
  }, [blocks, updateBlock]);

  const toggleLock = useCallback((id: string) => {
    updateBlock(id, { locked: !blocks.find(b => b.id === id)?.locked });
  }, [blocks, updateBlock]);

  const changeShape = useCallback((id: string, shape: VideoShape) => {
    updateBlock(id, { shape });
  }, [updateBlock]);

  const clearCanvas = useCallback(() => {
    if (confirm('Are you sure you want to clear all blocks?')) {
      setBlocks([]);
      setSelectedBlockId(null);
    }
  }, []);

  // Frame Management Functions
  const createFrame = useCallback((name: string) => {
    const newFrame: Frame = {
      id: `frame-${Date.now()}-${Math.random()}`,
      name: name || `Frame ${frames.length + 1}`,
      blocks: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isActive: false,
    };

    setFrames(prev => [...prev, newFrame]);
    console.log('✅ Frame created:', newFrame.name);
  }, [frames.length]);

  const switchFrame = useCallback((frameId: string) => {
    // Save current blocks to currently editing frame before switching
    if (editingFrameId) {
      setFrames(prev =>
        prev.map(f =>
          f.id === editingFrameId
            ? { ...f, blocks, updatedAt: Date.now() }
            : f
        )
      );
    }

    // Update active status
    setFrames(prev =>
      prev.map(f => ({
        ...f,
        isActive: f.id === frameId
      }))
    );

    // Load new frame's blocks
    const targetFrame = frames.find(f => f.id === frameId);
    if (targetFrame) {
      setBlocks(targetFrame.blocks || []);
      setActiveFrameId(frameId);
      setEditingFrameId(frameId); // Also set as editing frame
      setSelectedBlockId(null);
      console.log('✅ Switched to LIVE frame:', targetFrame.name);
    }
  }, [editingFrameId, blocks, frames]);

  const editFrame = useCallback((frameId: string) => {
    // Save current blocks to the frame we're currently editing
    if (editingFrameId) {
      setFrames(prev =>
        prev.map(f =>
          f.id === editingFrameId
            ? { ...f, blocks, updatedAt: Date.now() }
            : f
        )
      );
    }

    // Load target frame's blocks for editing WITHOUT changing active frame
    const targetFrame = frames.find(f => f.id === frameId);
    if (targetFrame) {
      setBlocks(targetFrame.blocks || []);
      setEditingFrameId(frameId); // Update which frame we're editing
      setSelectedBlockId(null);
      console.log('✅ Editing frame:', targetFrame.name, '(LIVE frame:', frames.find(f => f.id === activeFrameId)?.name || 'none', ')');
    }
  }, [editingFrameId, blocks, frames, activeFrameId]);

  const deleteFrame = useCallback((frameId: string) => {
    if (frames.length <= 1) {
      console.warn('⚠️ Cannot delete the last frame');
      return;
    }

    const frameToDelete = frames.find(f => f.id === frameId);
    if (!frameToDelete) return;

    // If deleting active frame, switch to another frame first
    if (frameId === activeFrameId) {
      const otherFrame = frames.find(f => f.id !== frameId);
      if (otherFrame) {
        setBlocks(otherFrame.blocks || []);
        setActiveFrameId(otherFrame.id);
      }
    }

    setFrames(prev => prev.filter(f => f.id !== frameId));
    console.log('✅ Frame deleted:', frameToDelete.name);
  }, [frames, activeFrameId]);

  const renameFrame = useCallback((frameId: string, newName: string) => {
    setFrames(prev =>
      prev.map(f =>
        f.id === frameId
          ? { ...f, name: newName, updatedAt: Date.now() }
          : f
      )
    );
    console.log('✅ Frame renamed to:', newName);
  }, []);

  const duplicateFrame = useCallback((frameId: string) => {
    const frameToDuplicate = frames.find(f => f.id === frameId);
    if (!frameToDuplicate) return;

    const duplicatedFrame: Frame = {
      id: `frame-${Date.now()}-${Math.random()}`,
      name: `${frameToDuplicate.name} (Copy)`,
      blocks: frameToDuplicate.blocks.map(block => ({
        ...block,
        id: `block-${Date.now()}-${Math.random()}`,
      })),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isActive: false,
    };

    setFrames(prev => [...prev, duplicatedFrame]);
    console.log('✅ Frame duplicated:', duplicatedFrame.name);
  }, [frames]);

  const updateCurrentFrame = useCallback(() => {
    if (!activeFrameId) return;

    setFrames(prev =>
      prev.map(f =>
        f.id === activeFrameId
          ? { ...f, blocks, updatedAt: Date.now() }
          : f
      )
    );
  }, [activeFrameId, blocks]);

  // Legacy save/load functions (for backward compatibility)
  const saveLayout = useCallback(() => {
    updateCurrentFrame();
    console.log('✅ Layout saved to current frame');
  }, [updateCurrentFrame]);

  const loadLayout = useCallback(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const data = JSON.parse(saved);
        if (data.frames && data.frames.length > 0) {
          setFrames(data.frames);
          const activeFrame = data.frames.find((f: Frame) => f.isActive) || data.frames[0];
          setActiveFrameId(activeFrame.id);
          setBlocks(activeFrame.blocks || []);
          console.log('✅ Frames loaded successfully');
        }
      } catch (e) {
        console.error('Failed to load frames:', e);
      }
    }
  }, []);

  return (
    <CanvasContext.Provider
      value={{
        // Blocks
        blocks,
        selectedBlockId,
        addBlock,
        updateBlock,
        deleteBlock,
        selectBlock,
        bringToFront,
        sendToBack,
        duplicateBlock,
        toggleVisibility,
        toggleLock,
        changeShape,
        clearCanvas,

        // Frames
        frames,
        activeFrameId,
        editingFrameId,
        createFrame,
        switchFrame,
        editFrame,
        deleteFrame,
        renameFrame,
        duplicateFrame,
        updateCurrentFrame,

        // Legacy
        saveLayout,
        loadLayout,

        // Settings
        snapToGrid,
        setSnapToGrid,
        snapToBlocks,
        setSnapToBlocks,
        snapThreshold,
        gridSize,
        setGridSize,
        showGrid,
        setShowGrid,
      }}
    >
      {children}
    </CanvasContext.Provider>
  );
}

export function useCanvas() {
  const context = useContext(CanvasContext);
  if (!context) {
    throw new Error('useCanvas must be used within CanvasProvider');
  }
  return context;
}
