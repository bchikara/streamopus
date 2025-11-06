// Preset audio tracks for streaming
// These files are located in /public/audio/

export interface PresetAudioTrack {
  id: string;
  name: string;
  filename: string;
  color: string;
  category: 'effect' | 'transition' | 'music';
}

export const PRESET_AUDIO_TRACKS: PresetAudioTrack[] = [
  {
    id: 'preset-1',
    name: 'Applause',
    filename: 'applause.mp3',
    color: '#8B5CF6',
    category: 'effect',
  },
  {
    id: 'preset-2',
    name: 'Drum Roll',
    filename: 'drum-roll.mp3',
    color: '#C084FC',
    category: 'effect',
  },
  {
    id: 'preset-3',
    name: 'Laughing',
    filename: 'laughing.mp3',
    color: '#F97316',
    category: 'effect',
  },
  {
    id: 'preset-4',
    name: 'Notification',
    filename: 'notification.mp3',
    color: '#F59E0B',
    category: 'effect',
  },
  {
    id: 'preset-5',
    name: 'Transition',
    filename: 'transition-1.mp3',
    color: '#6366F1',
    category: 'transition',
  },
  {
    id: 'preset-6',
    name: 'Outro Music',
    filename: 'outro-music.mp3',
    color: '#EC4899',
    category: 'music',
  },
  {
    id: 'preset-7',
    name: 'Background Beat',
    filename: 'background-beat.mp3',
    color: '#84CC16',
    category: 'music',
  },
];
