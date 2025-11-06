// Layout Configuration System for Opus Studio
// Inspired by Google Meet's dynamic layout system
// Fully extensible - add new layouts by adding to LAYOUT_CONFIGS array

export type LayoutType =
  | 'fullscreen'
  | 'split-50-50'
  | 'split-70-30'
  | 'split-50-50-reduced'
  | 'pip-circle-bottom'
  | 'overlay-top-right'
  | 'split-70-30-reduced';

export interface VideoTilePosition {
  // Position and size using Tailwind-like classes or percentages
  width: string;
  height: string;
  position?: 'absolute' | 'relative';
  top?: string;
  left?: string;
  right?: string;
  bottom?: string;
  rounded?: 'md' | 'lg' | 'xl' | '2xl' | 'full';
  zIndex?: number;
}

export interface LayoutConfig {
  id: LayoutType;
  name: string;
  description: string;
  maxParticipants: number; // Maximum participants this layout supports
  containerStyle: string; // Tailwind classes for the container
  tiles: VideoTilePosition[]; // Array of tile configurations
  reverseOrder?: boolean; // If true, render participants in reverse order (for PiP/overlay layouts)
}

// Layout Configuration Array - Based on Zoom/Google Meet standards
export const LAYOUT_CONFIGS: LayoutConfig[] = [
  {
    id: 'fullscreen',
    name: 'Full Screen',
    description: 'Single participant takes full screen',
    maxParticipants: 1,
    containerStyle: 'w-full h-full flex items-center justify-center p-0',
    tiles: [
      {
        width: 'w-full',
        height: 'h-full',
        position: 'relative',
        rounded: 'none',
      },
    ],
  },
  {
    id: 'split-50-50',
    name: 'Split 50-50',
    description: 'Two equal-width videos side by side',
    maxParticipants: 2,
    containerStyle: 'w-full h-full flex gap-4 p-0',
    tiles: [
      {
        width: 'flex-1',
        height: 'h-full',
        position: 'relative',
        rounded: 'none',
      },
      {
        width: 'flex-1',
        height: 'h-full',
        position: 'relative',
        rounded: 'none',
      },
    ],
  },
  {
    id: 'split-70-30',
    name: 'Sidebar (Speaker + Guest)',
    description: 'Main speaker 75% with sidebar 25%',
    maxParticipants: 2,
    containerStyle: 'w-full h-full flex gap-4 p-0',
    tiles: [
      {
        width: 'w-[75%]',
        height: 'h-full',
        position: 'relative',
        rounded: 'none',
      },
      {
        width: 'w-[25%]',
        height: 'h-full',
        position: 'relative',
        rounded: 'none',
      },
    ],
  },
  {
    id: 'split-50-50-reduced',
    name: 'Side-by-Side Reduced',
    description: 'Two videos with vertical padding',
    maxParticipants: 2,
    containerStyle: 'w-full h-full flex items-center justify-center gap-4 px-0 py-8',
    tiles: [
      {
        width: 'flex-1',
        height: 'h-full',
        position: 'relative',
        rounded: 'none',
      },
      {
        width: 'flex-1',
        height: 'h-full',
        position: 'relative',
        rounded: 'none',
      },
    ],
  },
  {
    id: 'pip-circle-bottom',
    name: 'Picture-in-Picture',
    description: 'Full screen with circular overlay (Zoom style)',
    maxParticipants: 2,
    containerStyle: 'w-full h-full relative p-0',
    reverseOrder: true, // Media stream (invite card) in background, host camera in overlay
    tiles: [
      {
        width: 'w-full',
        height: 'h-full',
        position: 'absolute',
        rounded: 'none',
        zIndex: 1,
      },
      {
        width: 'w-48',
        height: 'h-48',
        position: 'absolute',
        bottom: '2rem',
        right: '2rem',
        rounded: 'full',
        zIndex: 20,
      },
    ],
  },
  {
    id: 'overlay-top-right',
    name: 'Floating Overlay',
    description: 'Main with rectangular overlay top-right',
    maxParticipants: 2,
    containerStyle: 'w-full h-full relative p-0',
    reverseOrder: true, // Media stream (invite card) in background, host camera in overlay
    tiles: [
      {
        width: 'w-full',
        height: 'h-full',
        position: 'absolute',
        rounded: 'none',
        zIndex: 1,
      },
      {
        width: 'w-80',
        height: 'h-60',
        position: 'absolute',
        top: '2rem',
        right: '2rem',
        rounded: 'lg',
        zIndex: 20,
      },
    ],
  },
  {
    id: 'split-70-30-reduced',
    name: 'Sidebar Reduced',
    description: 'Main 75% with vertically centered sidebar',
    maxParticipants: 2,
    containerStyle: 'w-full h-full flex gap-4 items-center p-0',
    tiles: [
      {
        width: 'w-[75%]',
        height: 'h-full',
        position: 'relative',
        rounded: 'none',
      },
      {
        width: 'w-[25%]',
        height: 'h-[75%]',
        position: 'relative',
        rounded: 'none',
      },
    ],
  },
];

// Helper function to get layout configuration by ID
export function getLayoutConfig(layoutId: LayoutType): LayoutConfig {
  const config = LAYOUT_CONFIGS.find((layout) => layout.id === layoutId);
  if (!config) {
    console.warn(`Layout "${layoutId}" not found, falling back to fullscreen`);
    return LAYOUT_CONFIGS[0]; // Fallback to fullscreen
  }
  return config;
}

// Helper function to get layout by participant count
export function getLayoutByParticipantCount(count: number): LayoutConfig {
  // Find the first layout that can accommodate the participant count
  const layout = LAYOUT_CONFIGS.find((layout) => layout.maxParticipants >= count);
  return layout || LAYOUT_CONFIGS[LAYOUT_CONFIGS.length - 1]; // Return last layout as fallback
}
