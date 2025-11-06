'use client';

import { CanvasProvider } from '@/contexts/CanvasContext';
import CanvasWorkspace from '@/components/studio/canvas/CanvasWorkspace';
import CanvasSidebar from '@/components/studio/canvas/CanvasSidebar';
import CanvasToolbar from '@/components/studio/canvas/CanvasToolbar';
import FrameManager from '@/components/studio/canvas/FrameManager';

export default function CanvasPOCPage() {
  return (
    <CanvasProvider>
      <div className="h-screen w-screen bg-gradient-to-br from-[#0a0a0f] via-[#1a1d2e] to-[#0f0f14] overflow-hidden">
        {/* Top Toolbar */}
        <CanvasToolbar />

        <div className="flex h-[calc(100vh-64px)]">
          {/* Left Sidebar: Frame Manager */}
          <FrameManager />

          {/* Center: Canvas Workspace */}
          <CanvasWorkspace />

          {/* Right Sidebar: Block Controls */}
          <CanvasSidebar />
        </div>
      </div>
    </CanvasProvider>
  );
}
