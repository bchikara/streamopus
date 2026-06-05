'use client';

import { useEffect, useState } from 'react';
import { Rnd as RndBase, Props as RndProps, RndDragCallback, RndResizeCallback } from 'react-rnd';
import type { ComponentType } from 'react';

// react-rnd's exported `Rnd` (a PureComponent) does not satisfy React 19's JSX
// component constraint, so we retype it as a function component with its own
// `Props` type. This preserves full prop typing without resorting to `any`.
const Rnd = RndBase as unknown as ComponentType<RndProps>;
import { useCanvas } from '@/contexts/CanvasContext';
import { VideoBlock } from '@/types/canvas';
import { Lock, Unlock, Copy, Trash2, Circle, Square, RectangleHorizontal, Hexagon, Star, Diamond, Triangle, Clock } from 'lucide-react';

interface Props {
  block: VideoBlock;
}

export default function DraggableVideoBlock({ block }: Props) {
  const {
    blocks,
    selectedBlockId,
    selectBlock,
    updateBlock,
    deleteBlock,
    bringToFront,
    duplicateBlock,
    toggleLock,
    changeShape,
    snapToGrid,
    snapToBlocks,
    snapThreshold,
    gridSize,
  } = useCanvas();

  const isSelected = selectedBlockId === block.id;
  const [timeRemaining, setTimeRemaining] = useState<number | null>(null);

  // Handle timer auto-disappear
  useEffect(() => {
    if (block.timerEnabled && block.timerDuration && block.visible) {
      // Start timer if not started
      if (!block.timerStartedAt) {
        updateBlock(block.id, { timerStartedAt: Date.now() });
        return;
      }

      // Calculate remaining time
      const elapsed = (Date.now() - block.timerStartedAt) / 1000; // seconds
      const remaining = Math.max(0, block.timerDuration - elapsed);
      setTimeRemaining(Math.ceil(remaining));

      // Auto-hide when timer expires
      if (remaining <= 0) {
        updateBlock(block.id, { visible: false, timerStartedAt: undefined });
        return;
      }

      // Update every second
      const interval = setInterval(() => {
        const newElapsed = (Date.now() - block.timerStartedAt!) / 1000;
        const newRemaining = Math.max(0, block.timerDuration! - newElapsed);
        setTimeRemaining(Math.ceil(newRemaining));

        if (newRemaining <= 0) {
          updateBlock(block.id, { visible: false, timerStartedAt: undefined });
        }
      }, 1000);

      return () => clearInterval(interval);
    } else {
      setTimeRemaining(null);
    }
  }, [block.timerEnabled, block.timerDuration, block.timerStartedAt, block.visible, block.id, updateBlock]);

  // Calculate border radius based on shape
  const getBorderRadius = () => {
    switch (block.shape) {
      case 'circle':
        return '50%';
      case 'rounded':
        return '16px';
      case 'hexagon':
      case 'star':
      case 'diamond':
      case 'pentagon':
      case 'triangle':
        return '0px'; // Clip path will handle these
      case 'rectangle':
      default:
        return '0px';
    }
  };

  // Get clip path for complex shapes
  const getClipPath = () => {
    switch (block.shape) {
      case 'hexagon':
        return 'polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)';
      case 'star':
        return 'polygon(50% 0%, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%)';
      case 'diamond':
        return 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)';
      case 'triangle':
        return 'polygon(50% 0%, 0% 100%, 100% 100%)';
      case 'pentagon':
        return 'polygon(50% 0%, 100% 38%, 82% 100%, 18% 100%, 0% 38%)';
      default:
        return 'none';
    }
  };

  // Get icon/content based on block type
  const getBlockContent = () => {
    switch (block.type) {
      case 'video':
        return { icon: '📹', label: block.name };
      case 'image':
        return { icon: '🖼️', label: block.imageUrl ? 'Image' : 'No Image' };
      case 'text':
        return { icon: '📝', label: block.text || 'Text' };
      case 'sticker':
        return { icon: block.stickerEmoji || '😀', label: 'Sticker' };
      case 'banner':
        return { icon: '🏷️', label: block.text || 'Banner' };
      case 'music':
        return { icon: '🎵', label: 'Music' };
      case 'logo':
        return { icon: '💧', label: 'Logo' };
      case 'timer':
        return { icon: '⏱️', label: 'Timer' };
      case 'lower-third':
        return { icon: '📊', label: block.text || 'Lower Third' };
      default:
        return { icon: '📹', label: block.name };
    }
  };

  const content = getBlockContent();

  // Snap to grid helper
  const snapValue = (value: number) => {
    if (!snapToGrid) return value;
    return Math.round(value / gridSize) * gridSize;
  };

  // Snap to blocks helper - magnetic snapping
  const snapToOtherBlocks = (x: number, y: number, width: number, height: number) => {
    if (!snapToBlocks) return { x, y };

    let snappedX = x;
    let snappedY = y;
    let minXDist = snapThreshold + 1;
    let minYDist = snapThreshold + 1;

    // Check against all other blocks
    blocks.forEach(otherBlock => {
      if (otherBlock.id === block.id || !otherBlock.visible) return;

      const otherRight = otherBlock.x + otherBlock.width;
      const otherBottom = otherBlock.y + otherBlock.height;
      const thisRight = x + width;
      const thisBottom = y + height;

      // Snap left edge to other's right edge
      const distLeftToRight = Math.abs(x - otherRight);
      if (distLeftToRight < minXDist && distLeftToRight <= snapThreshold) {
        snappedX = otherRight;
        minXDist = distLeftToRight;
      }

      // Snap right edge to other's left edge
      const distRightToLeft = Math.abs(thisRight - otherBlock.x);
      if (distRightToLeft < minXDist && distRightToLeft <= snapThreshold) {
        snappedX = otherBlock.x - width;
        minXDist = distRightToLeft;
      }

      // Snap left edges together
      const distLeftToLeft = Math.abs(x - otherBlock.x);
      if (distLeftToLeft < minXDist && distLeftToLeft <= snapThreshold) {
        snappedX = otherBlock.x;
        minXDist = distLeftToLeft;
      }

      // Snap right edges together
      const distRightToRight = Math.abs(thisRight - otherRight);
      if (distRightToRight < minXDist && distRightToRight <= snapThreshold) {
        snappedX = otherRight - width;
        minXDist = distRightToRight;
      }

      // Snap top edge to other's bottom edge
      const distTopToBottom = Math.abs(y - otherBottom);
      if (distTopToBottom < minYDist && distTopToBottom <= snapThreshold) {
        snappedY = otherBottom;
        minYDist = distTopToBottom;
      }

      // Snap bottom edge to other's top edge
      const distBottomToTop = Math.abs(thisBottom - otherBlock.y);
      if (distBottomToTop < minYDist && distBottomToTop <= snapThreshold) {
        snappedY = otherBlock.y - height;
        minYDist = distBottomToTop;
      }

      // Snap top edges together
      const distTopToTop = Math.abs(y - otherBlock.y);
      if (distTopToTop < minYDist && distTopToTop <= snapThreshold) {
        snappedY = otherBlock.y;
        minYDist = distTopToTop;
      }

      // Snap bottom edges together
      const distBottomToBottom = Math.abs(thisBottom - otherBottom);
      if (distBottomToBottom < minYDist && distBottomToBottom <= snapThreshold) {
        snappedY = otherBottom - height;
        minYDist = distBottomToBottom;
      }
    });

    return { x: snappedX, y: snappedY };
  };

  if (!block.visible) return null;

  return (
    <Rnd
      position={{ x: block.x, y: block.y }}
      size={{ width: block.width, height: block.height }}
      onDragStart={() => {
        selectBlock(block.id);
        bringToFront(block.id);
      }}
      onDrag={((_e, d) => {
        let x = d.x;
        let y = d.y;

        // Apply grid snapping first if enabled
        if (snapToGrid) {
          x = snapValue(x);
          y = snapValue(y);
        }

        // Then apply block-to-block snapping if enabled
        if (snapToBlocks) {
          const snapped = snapToOtherBlocks(x, y, block.width, block.height);
          x = snapped.x;
          y = snapped.y;
        }

        updateBlock(block.id, { x, y });
      }) satisfies RndDragCallback}
      onResizeStop={((_e, _direction, ref, _delta, position) => {
        updateBlock(block.id, {
          width: parseInt(ref.style.width),
          height: parseInt(ref.style.height),
          x: snapValue(position.x),
          y: snapValue(position.y),
        });
      }) satisfies RndResizeCallback}
      bounds="parent"
      disableDragging={block.locked}
      enableResizing={!block.locked}
      style={{
        zIndex: block.zIndex,
      }}
      className={`group ${isSelected ? 'selected-block' : ''}`}
    >
      <div
        className={`
          relative w-full h-full transition-all duration-200
          ${isSelected ? 'ring-4 ring-opus-purple-500 ring-opacity-75' : ''}
          ${block.locked ? 'cursor-not-allowed' : 'cursor-move'}
        `}
        style={{
          background: block.backgroundColor || `linear-gradient(135deg, ${block.color} 0%, ${block.color}dd 100%)`,
          borderRadius: getBorderRadius(),
          clipPath: getClipPath(),
          opacity: block.opacity || 1,
          transform: `rotate(${block.rotation || 0}deg)`,
          boxShadow: isSelected
            ? '0 20px 40px rgba(139, 92, 246, 0.3), 0 0 0 1px rgba(139, 92, 246, 0.5)'
            : '0 10px 30px rgba(0, 0, 0, 0.5)',
        }}
        onClick={(e) => {
          e.stopPropagation();
          selectBlock(block.id);
          bringToFront(block.id);
        }}
      >
        {/* Block Content */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-white p-4">
          {/* Render based on block type */}
          {block.type === 'image' && block.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- user-dragged image at arbitrary canvas size; next/image needs fixed dims
            <img
              src={block.imageUrl}
              alt={block.name}
              className="w-full h-full object-cover"
            />
          ) : block.type === 'text' ? (
            <div
              className="w-full h-full flex items-center justify-center text-center p-4"
              style={{
                fontSize: block.fontSize || 24,
                color: block.fontColor || '#ffffff',
              }}
            >
              {block.text || 'Enter text...'}
            </div>
          ) : block.type === 'sticker' ? (
            <div className="text-8xl">
              {block.stickerEmoji || '😀'}
            </div>
          ) : block.type === 'banner' ? (
            <div className="w-full h-full flex items-center justify-center px-6">
              <div className="text-2xl font-bold text-center">
                {block.text || 'Banner Text'}
              </div>
            </div>
          ) : (
            <>
              <div className="text-6xl mb-2">{content.icon}</div>
              <div className="text-sm font-semibold text-center backdrop-blur-sm bg-black/30 px-3 py-1 rounded-lg">
                {content.label}
              </div>
              <div className="text-xs opacity-60 mt-1">
                {Math.round(block.width)} × {Math.round(block.height)}
              </div>
            </>
          )}
        </div>

        {/* Control Bar (visible on hover or when selected) */}
        {isSelected && (
          <div className="absolute -top-12 left-0 right-0 flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
            <div className="bg-black/90 backdrop-blur-xl rounded-lg px-2 py-1.5 flex gap-1 border border-white/10 shadow-2xl">
              {/* Shape Controls */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeShape(block.id, 'rectangle');
                }}
                className={`p-1.5 rounded transition-colors ${
                  block.shape === 'rectangle'
                    ? 'bg-opus-purple-600 text-white'
                    : 'hover:bg-white/10 text-gray-400'
                }`}
                title="Rectangle"
              >
                <Square className="w-4 h-4" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeShape(block.id, 'rounded');
                }}
                className={`p-1.5 rounded transition-colors ${
                  block.shape === 'rounded'
                    ? 'bg-opus-purple-600 text-white'
                    : 'hover:bg-white/10 text-gray-400'
                }`}
                title="Rounded"
              >
                <RectangleHorizontal className="w-4 h-4" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeShape(block.id, 'circle');
                }}
                className={`p-1.5 rounded transition-colors ${
                  block.shape === 'circle'
                    ? 'bg-opus-purple-600 text-white'
                    : 'hover:bg-white/10 text-gray-400'
                }`}
                title="Circle"
              >
                <Circle className="w-4 h-4" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeShape(block.id, 'hexagon');
                }}
                className={`p-1.5 rounded transition-colors ${
                  block.shape === 'hexagon'
                    ? 'bg-opus-purple-600 text-white'
                    : 'hover:bg-white/10 text-gray-400'
                }`}
                title="Hexagon"
              >
                <Hexagon className="w-4 h-4" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeShape(block.id, 'star');
                }}
                className={`p-1.5 rounded transition-colors ${
                  block.shape === 'star'
                    ? 'bg-opus-purple-600 text-white'
                    : 'hover:bg-white/10 text-gray-400'
                }`}
                title="Star"
              >
                <Star className="w-4 h-4" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeShape(block.id, 'diamond');
                }}
                className={`p-1.5 rounded transition-colors ${
                  block.shape === 'diamond'
                    ? 'bg-opus-purple-600 text-white'
                    : 'hover:bg-white/10 text-gray-400'
                }`}
                title="Diamond"
              >
                <Diamond className="w-4 h-4" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeShape(block.id, 'triangle');
                }}
                className={`p-1.5 rounded transition-colors ${
                  block.shape === 'triangle'
                    ? 'bg-opus-purple-600 text-white'
                    : 'hover:bg-white/10 text-gray-400'
                }`}
                title="Triangle"
              >
                <Triangle className="w-4 h-4" />
              </button>

              <div className="w-px h-6 bg-white/10 mx-1"></div>

              {/* Lock Toggle */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  toggleLock(block.id);
                }}
                className="p-1.5 hover:bg-white/10 rounded transition-colors text-gray-400"
                title={block.locked ? 'Unlock' : 'Lock'}
              >
                {block.locked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
              </button>

              {/* Duplicate */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  duplicateBlock(block.id);
                }}
                className="p-1.5 hover:bg-white/10 rounded transition-colors text-gray-400"
                title="Duplicate"
              >
                <Copy className="w-4 h-4" />
              </button>

              {/* Delete */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  deleteBlock(block.id);
                }}
                className="p-1.5 hover:bg-red-500/20 rounded transition-colors text-red-400"
                title="Delete"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Lock Indicator */}
        {block.locked && (
          <div className="absolute top-2 right-2 bg-black/70 backdrop-blur-sm rounded-full p-1.5">
            <Lock className="w-3 h-3 text-yellow-400" />
          </div>
        )}

        {/* Timer Indicator */}
        {block.timerEnabled && timeRemaining !== null && timeRemaining > 0 && (
          <div className="absolute top-2 left-2 bg-black/70 backdrop-blur-sm rounded-lg px-2 py-1 flex items-center gap-1.5">
            <Clock className="w-3 h-3 text-opus-purple-400 animate-pulse" />
            <span className="text-white text-xs font-semibold">{timeRemaining}s</span>
          </div>
        )}

        {/* Resize Handles (only show when selected and not locked) */}
        {isSelected && !block.locked && (
          <>
            {/* Corner handles with visual indicators */}
            <div className="absolute -top-1 -left-1 w-3 h-3 bg-opus-purple-500 rounded-full border-2 border-white"></div>
            <div className="absolute -top-1 -right-1 w-3 h-3 bg-opus-purple-500 rounded-full border-2 border-white"></div>
            <div className="absolute -bottom-1 -left-1 w-3 h-3 bg-opus-purple-500 rounded-full border-2 border-white"></div>
            <div className="absolute -bottom-1 -right-1 w-3 h-3 bg-opus-purple-500 rounded-full border-2 border-white"></div>
          </>
        )}
      </div>
    </Rnd>
  );
}
