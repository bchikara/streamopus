'use client';

import { useState } from 'react';

interface LayoutPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectLayout: (layoutId: string) => void;
}

interface LayoutOption {
  id: string;
  icon: React.ReactNode;
}

export default function LayoutPanel({ isOpen, onClose: _onClose, onSelectLayout }: LayoutPanelProps) {
  const [selectedLayout, setSelectedLayout] = useState('split-50-50');

  const layouts: LayoutOption[] = [
    {
      // Image #2 - Full screen layout
      id: 'fullscreen',
      icon: (
        <div className="w-full h-full bg-gray-500/70 rounded-lg"></div>
      ),
    },
    {
      // Image #3 - 50%-50% vertical split
      id: 'split-50-50',
      icon: (
        <div className="w-full h-full flex gap-2">
          <div className="flex-1 bg-gray-500/70 rounded-lg"></div>
          <div className="flex-1 bg-gray-500/70 rounded-lg"></div>
        </div>
      ),
    },
    {
      // Image #4 - 70-30 layout (main + sidebar) - podcast/livestream style
      id: 'split-70-30',
      icon: (
        <div className="w-full h-full flex gap-2">
          <div className="w-[68%] bg-gray-500/70 rounded-lg"></div>
          <div className="flex-1 bg-gray-500/70 rounded-lg"></div>
        </div>
      ),
    },
    {
      // Image #5 - 50-50 horizontal split with reduced height
      id: 'split-50-50-reduced',
      icon: (
        <div className="w-full h-full flex items-center justify-center px-2">
          <div className="w-full h-[70%] flex gap-2">
            <div className="flex-1 bg-gray-500/70 rounded-md"></div>
            <div className="flex-1 bg-gray-500/70 rounded-md"></div>
          </div>
        </div>
      ),
    },
    {
      // Image #6 - Full width with circular PiP on bottom right
      id: 'pip-circle-bottom',
      icon: (
        <div className="w-full h-full bg-gray-500/70 rounded-lg relative">
          <div className="absolute bottom-2 right-2 w-[28%] h-[45%] bg-gray-400/90 rounded-full"></div>
        </div>
      ),
    },
    {
      // Image #7 - 90% main view with 20% overlay (10% on top, 10% outside)
      id: 'overlay-top-right',
      icon: (
        <div className="w-full h-full flex items-center justify-start pl-1">
          <div className="w-[90%] h-[85%] bg-gray-500/70 rounded-lg relative">
            <div className="absolute top-2 -right-3 w-[22%] h-[45%] bg-gray-400/90 rounded-md"></div>
          </div>
        </div>
      ),
    },
    {
      // Image #8 - 70-30 with 30% reduced height (sidebar smaller)
      id: 'split-70-30-reduced',
      icon: (
        <div className="w-full h-full flex gap-2 items-center">
          <div className="w-[68%] h-full bg-gray-500/70 rounded-lg"></div>
          <div className="flex-1 h-[65%] bg-gray-500/70 rounded-lg"></div>
        </div>
      ),
    },
  ];

  const handleSelectLayout = (layoutId: string) => {
    setSelectedLayout(layoutId);
    onSelectLayout(layoutId);
  };

  return (
    <div className={`w-full z-50 transition-all duration-300 ease-out flex-shrink-0 ${
      isOpen ? 'h-auto opacity-100 py-4' : 'h-0 opacity-0 pointer-events-none overflow-hidden'
    }`}>
      <div className="max-w-5xl mx-auto px-8">
        {/* Layout Options */}
        <div className="flex items-center justify-center gap-6">
          {layouts.map((layout) => (
            <button
              key={layout.id}
              onClick={() => handleSelectLayout(layout.id)}
              className={`w-32 h-20 rounded-xl p-3 transition-all ${
                selectedLayout === layout.id
                  ? 'bg-[#5a5d7a] border-2 border-[#7c7f9f]'
                  : 'bg-[#3a3d4a] border-2 border-[#4a4d5a] hover:border-[#5a5d6a]'
              }`}
            >
              <div className="w-full h-full">
                {layout.icon}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
