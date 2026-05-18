// Canvas Video Block Types

export type VideoShape =
  | 'rectangle'
  | 'circle'
  | 'rounded'
  | 'hexagon'
  | 'star'
  | 'diamond'
  | 'triangle'
  | 'pentagon';

export type BlockType =
  | 'video'        // Participant video
  | 'image'        // Static image/graphic
  | 'text'         // Text overlay
  | 'sticker'      // Emoji/sticker
  | 'banner'       // Animated banner
  | 'music'        // Audio control
  | 'logo'         // Watermark
  | 'timer'        // Countdown
  | 'lower-third'; // Name/title graphic

export interface VideoBlock {
  id: string;
  name: string;
  type: BlockType;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  shape: VideoShape;
  visible: boolean;
  locked: boolean;
  color: string; // For POC, will be video stream later
  borderColor?: string;
  borderWidth?: number;
  opacity?: number;
  rotation?: number;

  // Type-specific properties
  imageUrl?: string;           // For image/logo blocks
  text?: string;               // For text/banner/lower-third blocks
  fontSize?: number;           // For text blocks
  fontColor?: string;          // For text blocks
  backgroundColor?: string;    // For banner/text blocks
  stickerEmoji?: string;       // For sticker blocks
  audioUrl?: string;           // For music blocks
  autoHideAfter?: number;      // For banner/text (milliseconds)
  animationType?: 'slide' | 'fade' | 'bounce' | 'none';

  // Timer feature - auto-disappear after X seconds
  timerEnabled?: boolean;      // Enable/disable timer
  timerDuration?: number;      // Duration in seconds
  timerStartedAt?: number;     // Timestamp when timer started
}

// Frame represents a saved layout configuration
export interface Frame {
  id: string;
  name: string;
  blocks: VideoBlock[];
  thumbnail?: string; // Base64 thumbnail for preview
  createdAt: number;
  updatedAt: number;
  isActive: boolean;
}

export interface CanvasState {
  // Multiple frames support
  frames: Frame[];
  activeFrameId: string | null;

  // Current working state
  blocks: VideoBlock[];
  selectedBlockId: string | null;

  // Canvas settings
  canvasWidth: number;
  canvasHeight: number;
  snapToGrid: boolean;
  gridSize: number;
  showGrid: boolean;
}

export interface CanvasSettings {
  snapToGrid: boolean;
  gridSize: number;
  showGrid: boolean;
  showRulers: boolean;
  backgroundColor: string;
}

export interface CanvasContextType {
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

  frames: Frame[];
  activeFrameId: string | null;
  editingFrameId: string | null;
  createFrame: (name: string) => void;
  switchFrame: (frameId: string) => void;
  editFrame: (frameId: string) => void;
  deleteFrame: (frameId: string) => void;
  renameFrame: (frameId: string, newName: string) => void;
  duplicateFrame: (frameId: string) => void;
  updateCurrentFrame: () => void;

  saveLayout: () => void;
  loadLayout: () => void;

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
