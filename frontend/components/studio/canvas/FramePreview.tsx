'use client';

import { Frame } from '@/types/canvas';

interface FramePreviewProps {
  frame: Frame;
  isActive: boolean;
}

export default function FramePreview({ frame, isActive }: FramePreviewProps) {
  // Scale factor for mini preview (100:1 ratio for example)
  const PREVIEW_WIDTH = 180;
  const PREVIEW_HEIGHT = 120;
  const CANVAS_WIDTH = 1920; // Assume standard canvas size
  const CANVAS_HEIGHT = 1080;
  const scaleX = PREVIEW_WIDTH / CANVAS_WIDTH;
  const scaleY = PREVIEW_HEIGHT / CANVAS_HEIGHT;

  // Helper to get border radius based on shape
  const getBorderRadius = (shape: string) => {
    switch (shape) {
      case 'circle':
        return '50%';
      case 'rounded':
        return '8px';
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

  // Helper to get clip path for complex shapes
  const getClipPath = (shape: string) => {
    switch (shape) {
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

  return (
    <div
      className={`
        relative rounded-lg overflow-hidden
        transition-all duration-200
        ${isActive ? 'ring-2 ring-opus-purple-500 ring-offset-2 ring-offset-[#1a1d2e]' : ''}
      `}
      style={{
        width: PREVIEW_WIDTH,
        height: PREVIEW_HEIGHT,
        background: 'linear-gradient(135deg, #1a1d2e 0%, #0a0a0f 100%)',
      }}
    >
      {/* Grid background */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: `
            linear-gradient(rgba(139, 92, 246, 0.03) 1px, transparent 1px),
            linear-gradient(90deg, rgba(139, 92, 246, 0.03) 1px, transparent 1px)
          `,
          backgroundSize: '20px 20px',
        }}
      />

      {/* Render mini blocks */}
      {frame.blocks.map((block) => {
        if (!block.visible) return null;

        const blockStyle = {
          position: 'absolute' as const,
          left: block.x * scaleX,
          top: block.y * scaleY,
          width: block.width * scaleX,
          height: block.height * scaleY,
          background: block.color,
          borderRadius: getBorderRadius(block.shape),
          clipPath: getClipPath(block.shape),
          opacity: block.opacity || 1,
          transform: `rotate(${block.rotation || 0}deg)`,
          border: '1px solid rgba(255, 255, 255, 0.1)',
          zIndex: block.zIndex,
        };

        return <div key={block.id} style={blockStyle} />;
      })}

      {/* Empty state */}
      {frame.blocks.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-gray-500 text-xs">Empty</div>
        </div>
      )}

      {/* Active indicator */}
      {isActive && (
        <div className="absolute top-1 right-1">
          <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse shadow-lg shadow-green-400/50" />
        </div>
      )}

      {/* Block count badge */}
      {frame.blocks.length > 0 && (
        <div className="absolute bottom-1 right-1 bg-black/70 backdrop-blur-sm rounded px-1.5 py-0.5">
          <span className="text-white text-[10px] font-semibold">
            {frame.blocks.length} {frame.blocks.length === 1 ? 'block' : 'blocks'}
          </span>
        </div>
      )}
    </div>
  );
}
