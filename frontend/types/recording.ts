// Recording quality presets
export type RecordingQuality = '4k' | '1080p' | '720p' | '480p';

// Upload timing preference
export type UploadPreference = 'during' | 'after' | 'manual';

// Quality configurations
export interface QualityConfig {
  label: string;
  width: number;
  height: number;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
  frameRate: number;
  description: string;
}

export const QUALITY_PRESETS: Record<RecordingQuality, QualityConfig> = {
  '4k': {
    label: '4K Ultra HD',
    width: 3840,
    height: 2160,
    videoBitsPerSecond: 20000000, // 20 Mbps
    audioBitsPerSecond: 320000, // 320 kbps
    frameRate: 30,
    description: 'Best quality, largest file size (~2.5 GB/hour)'
  },
  '1080p': {
    label: '1080p Full HD',
    width: 1920,
    height: 1080,
    videoBitsPerSecond: 8000000, // 8 Mbps
    audioBitsPerSecond: 192000, // 192 kbps
    frameRate: 30,
    description: 'High quality, balanced file size (~1 GB/hour)'
  },
  '720p': {
    label: '720p HD',
    width: 1280,
    height: 720,
    videoBitsPerSecond: 5000000, // 5 Mbps
    audioBitsPerSecond: 128000, // 128 kbps
    frameRate: 30,
    description: 'Good quality, smaller file size (~600 MB/hour)'
  },
  '480p': {
    label: '480p SD',
    width: 854,
    height: 480,
    videoBitsPerSecond: 2500000, // 2.5 Mbps
    audioBitsPerSecond: 96000, // 96 kbps
    frameRate: 30,
    description: 'Lower quality, smallest file size (~300 MB/hour)'
  }
};

// Upload preference descriptions
export const UPLOAD_PREFERENCES = {
  during: {
    label: 'During Stream',
    description: 'Upload chunks while recording (requires good internet)',
    icon: '📡'
  },
  after: {
    label: 'After Stream',
    description: 'Upload all chunks after recording ends (recommended)',
    icon: '⏱️'
  },
  manual: {
    label: 'Manual Upload',
    description: 'Upload later from /uploads page (for slow internet)',
    icon: '📥'
  }
} as const;

// User recording settings
export interface RecordingSettings {
  quality: RecordingQuality;
  uploadPreference: UploadPreference;
  streamQuality: '1080p' | '720p' | '480p'; // Separate streaming quality
}

// Default settings
export const DEFAULT_RECORDING_SETTINGS: RecordingSettings = {
  quality: '1080p',
  uploadPreference: 'after',
  streamQuality: '720p'
};
