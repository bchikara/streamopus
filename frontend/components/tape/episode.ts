/**
 * The demo episode the landing page is built around: one real conversation
 * (Mixkit stock footage, free commercial licence) with a scripted transcript.
 * The waveform peaks are measured from that transcript spoken aloud, so the
 * bars line up with the captions instead of being random noise.
 *
 * Assets live in public/landing/tape/ (episode, 1 fps frame strip, three 9:16 cuts).
 */

export const EPISODE_SRC = {
  mp4: '/landing/tape/episode.mp4',
  webm: '/landing/tape/episode.webm',
  poster: '/landing/tape/poster.jpg',
  /** 24 frames, one per second, 192x108 each, laid side by side. */
  strip: '/landing/tape/strip.jpg',
  /** Same layout, each person's own camera only (for the per-track lanes). */
  stripMaya: '/landing/tape/strip-maya.jpg',
  stripSam: '/landing/tape/strip-sam.jpg',
} as const;

export const EPISODE_DURATION = 23.79;
export const STRIP_FRAMES = 24;

export interface Cue {
  start: number;
  end: number;
  speaker: 'Maya' | 'Sam';
  text: string;
}

export const CUES: readonly Cue[] = [
  { start: 2.4, end: 4.63, speaker: 'Sam', text: "So when did you actually quit the day job?" },
  { start: 5.23, end: 8.38, speaker: 'Maya', text: "Honestly? The week my first clip did a million views." },
  { start: 8.98, end: 11.31, speaker: 'Sam', text: "One clip. From a two hour episode." },
  { start: 11.91, end: 14.72, speaker: 'Maya', text: "Forty seconds. I almost cut that part." },
  { start: 15.32, end: 19.16, speaker: 'Sam', text: "That's the thing nobody tells you. The good bit is always buried." },
  { start: 19.76, end: 23.19, speaker: 'Maya', text: "So now I record once, and I let the moments find me." },
];

export interface Clip {
  start: number;
  end: number;
  video: string;
  poster: string;
  caption: string;
  platform: string;
  when: string;
}

/** The three moments Cue "finds"; each is a real 9:16 crop of the episode. */
export const CLIPS: readonly Clip[] = [
  { start: 5.23, end: 8.38, video: '/landing/tape/clip0.mp4', poster: '/landing/tape/clip0.jpg', caption: 'The week my first clip did a million views.', platform: 'TikTok', when: 'Tuesday, 9:00 am' },
  { start: 15.32, end: 19.16, video: '/landing/tape/clip1.mp4', poster: '/landing/tape/clip1.jpg', caption: 'The good bit is always buried.', platform: 'YouTube Shorts', when: 'Wednesday, 6:30 pm' },
  { start: 19.76, end: 23.19, video: '/landing/tape/clip2.mp4', poster: '/landing/tape/clip2.jpg', caption: 'I record once, and let the moments find me.', platform: 'Instagram Reels', when: 'Friday, 12:15 pm' },
];

/** Loudness per slice of the episode, 0..1, 240 slices. */
export const PEAKS: readonly number[] = [
  0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
  0.0, 0.0, 0.0, 0.0, 0.181, 0.635, 0.781, 0.587, 0.545, 0.325, 0.72, 0.463, 0.628, 0.433, 0.133, 0.54, 0.628, 0.091, 0.645, 0.347,
  0.421, 0.643, 0.514, 0.426, 0.443, 0.209, 0.038, 0.0, 0.0, 0.0, 0.0, 0.0, 0.198, 0.89, 0.873, 0.449, 0.528, 0.58, 0.167, 0.024,
  0.024, 0.668, 0.736, 0.852, 0.336, 0.879, 0.551, 0.527, 0.768, 0.241, 0.138, 0.863, 0.3, 0.676, 0.733, 1.0, 0.837, 0.901, 0.882, 0.542,
  0.864, 0.691, 0.467, 0.164, 0.025, 0.0, 0.0, 0.0, 0.0, 0.0, 0.098, 0.626, 0.399, 0.146, 0.358, 0.317, 0.072, 0.023, 0.026, 0.053,
  0.44, 0.494, 0.195, 0.742, 0.619, 0.586, 0.627, 0.655, 0.174, 0.411, 0.268, 0.248, 0.122, 0.049, 0.004, 0.0, 0.0, 0.0, 0.0, 0.0,
  0.046, 0.795, 0.716, 0.87, 0.352, 0.809, 0.24, 0.631, 0.428, 0.145, 0.023, 0.024, 0.517, 0.826, 0.853, 0.869, 0.972, 0.703, 0.144, 0.449,
  0.618, 0.628, 0.707, 0.059, 0.388, 0.787, 0.574, 0.215, 0.015, 0.0, 0.0, 0.0, 0.0, 0.0, 0.088, 0.558, 0.377, 0.347, 0.419, 0.545,
  0.5, 0.516, 0.677, 0.518, 0.509, 0.516, 0.214, 0.651, 0.444, 0.278, 0.349, 0.139, 0.089, 0.045, 0.025, 0.077, 0.571, 0.533, 0.681, 0.255,
  0.719, 0.545, 0.502, 0.78, 0.567, 0.739, 0.433, 0.388, 0.436, 0.26, 0.278, 0.241, 0.077, 0.011, 0.0, 0.0, 0.0, 0.0, 0.0, 0.144,
  0.615, 0.905, 0.905, 0.829, 0.798, 0.736, 0.83, 0.144, 0.828, 0.448, 0.748, 0.787, 0.552, 0.16, 0.112, 0.024, 0.157, 0.875, 0.709, 0.766,
  0.807, 0.492, 0.782, 0.982, 0.879, 0.966, 0.467, 0.163, 0.83, 0.896, 0.766, 0.849, 0.6, 0.194, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
];

export function cueAt(time: number): Cue | null {
  return CUES.find((c) => time >= c.start && time <= c.end) ?? null;
}

export function timecode(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
