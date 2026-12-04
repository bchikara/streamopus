// Live-state key lists and the schedule line (Cue's runtime shim; same names as the theme contract).

export const GLOBAL_KEYS = ['schedule', 'handle', 'socialsMode', 'show', 'tts', 'credits', 'music', 'countdownMinutes'];
export const PROFILE_KEYS = ['nowPlaying', 'tickerMessages', 'tickerSpeed', 'brbMessage', 'endingMessage', 'moments', 'lowerThirds', 'webcam', 'palette', 'streamInfo'];
export const GOAL_PROFILE_FIELDS = ['label', 'target', 'mode', 'autoEvery', 'autoShow'];
export const GOAL_GLOBAL_FIELDS = ['current', 'sync'];

export function scheduleLine(schedule, fallback) {
  return String(schedule ?? '').trim() || fallback;
}
