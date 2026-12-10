/**
 * Keep music out of recordings and clips (tracker rec-music-filter). Pure rules; DB work is in
 * services/musicFilter.ts.
 *
 * Patterns: Twitch Soundtrack (music rides its own audio track that VODs and clips never get),
 * Restream's VOD music filter (one switch, set once) and YouTube Studio's copyright Checks (a note
 * before publishing, never a block). Cue already records each source on its own track, so:
 * - music played through Cue (soundboard, clips played into the show) is recorded on its own
 *   track, source 'music', never mixed into anyone's voice track;
 * - the live stream carries the music; with the setup's switch on, the saved finished show
 *   (program recording), and so replays and clips cut from it, leave it out;
 * - computer or screen sound is one mixed source Cue cannot split, so it is only warned about;
 * - nothing here is a copyright check: real audio fingerprinting needs an outside service
 *   (owner decision, docs/OWNER_ACTIONS.md).
 */

/** Platforms whose VODs and clips are muted or claimed over music (Twitch DMCA, YouTube Content ID). */
export const MUSIC_STRICT_PLATFORMS: readonly string[] = ['twitch', 'youtube'];

export interface SetupMusicFacts { musicOut?: boolean | null; destinations?: Array<{ platform?: string }> }

/** The switch as it stands: the creator's choice, else on when the setup streams to Twitch or YouTube. */
export function musicKeptOut(setup: SetupMusicFacts | null | undefined): boolean {
  if (!setup) return false;
  if (typeof setup.musicOut === 'boolean') return setup.musicOut;
  return (setup.destinations ?? []).some((d) => MUSIC_STRICT_PLATFORMS.includes(String(d.platform)));
}

/** The program recording's egress layout: the /egress page leaves Cue's music out for this one. */
export const PROGRAM_LAYOUT = 'stage';
export const PROGRAM_LAYOUT_NO_MUSIC = 'stage-nomusic';
export const programLayout = (musicOut: boolean): string => (musicOut ? PROGRAM_LAYOUT_NO_MUSIC : PROGRAM_LAYOUT);

/** Scene layer types whose sound is the host's computer or a shared window (mixed; may hold music). */
interface LayerLike { type?: unknown; visible?: unknown; muted?: unknown; props?: unknown }
interface SceneLike { layers?: unknown }

/** Does any scene play computer or window sound into the show? */
export function scenesPlayComputerSound(scenes: unknown): boolean {
  if (!Array.isArray(scenes)) return false;
  return scenes.some((s: SceneLike) => Array.isArray(s?.layers) && (s.layers as LayerLike[]).some((l) => {
    if (!l || l.visible === false || l.muted === true) return false;
    if (l.type === 'desktop') return true;
    const props = (l.props && typeof l.props === 'object' ? l.props : {}) as { audio?: unknown };
    return l.type === 'display' && Boolean(props.audio);
  }));
}

/** What a take holds that may be music, from its stored facts and its tracks. */
export interface TakeMusicFacts {
  /** The setup's switch was on for this take. */
  musicOut?: boolean;
  /** Computer or window sound was in the show while it recorded. */
  computerSound?: boolean;
  /** Source types of the take's ready tracks. */
  sources: string[];
}

export interface MusicRisk {
  /** Cue's own music is on a separate track ('music'). */
  musicTrack: boolean;
  /** The finished show (program track) may carry Cue's music: recorded with the switch off. */
  programMusic: boolean;
  /** A mixed source (computer or screen sound) may hold music Cue cannot take out. */
  mixed: boolean;
  /** One calm line for the editor and clip review, or null. */
  warning: string | null;
  /** Remind before publishing (a reminder, not a fingerprint check). */
  remind: boolean;
}

export const MIXED_WARNING = 'Music may be included: this take has computer or screen sound, which Cue cannot separate. Mute it where music plays.';
export const PROGRAM_WARNING = 'Music played through Cue is in the finished show of this take (Keep music out was off).';

export function musicRisk(f: TakeMusicFacts): MusicRisk {
  const musicTrack = f.sources.includes('music');
  const hasProgram = f.sources.includes('program');
  const programMusic = hasProgram && musicTrack && !f.musicOut;
  const mixed = f.sources.includes('system-audio') || (hasProgram && Boolean(f.computerSound));
  const warning = mixed ? MIXED_WARNING : programMusic ? PROGRAM_WARNING : null;
  return { musicTrack, programMusic, mixed, warning, remind: mixed || programMusic };
}

/** The pre-publish note (composer). Says plainly that it is not a check. */
export const COPYRIGHT_REMINDER = 'This may contain music. Platforms can mute, block or claim videos with copyrighted music. Cue does not check for copyrighted music: post only music you have the rights to.';

/** A muted stretch of computer sound, seconds on the take's clock. */
export interface SoundMute { startSec: number; endSec: number }
export const MAX_SOUND_MUTES = 50;

/** Cleans a list of mutes to sorted, merged, in-range stretches; a string is the refusal. */
export function cleanSoundMutes(raw: unknown, durationSec: number): SoundMute[] | string {
  if (!Array.isArray(raw)) return 'mutes must be a list';
  if (raw.length > MAX_SOUND_MUTES) return `At most ${MAX_SOUND_MUTES} muted stretches`;
  const out: SoundMute[] = [];
  for (const m of raw) {
    const a = Number((m as SoundMute)?.startSec);
    const b = Number((m as SoundMute)?.endSec);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b - a < 0.1) return 'Each muted stretch needs a start before its end';
    const lo = Math.max(0, a);
    const hi = durationSec > 0 ? Math.min(durationSec, b) : b;
    if (hi - lo >= 0.1) out.push({ startSec: Math.round(lo * 1000) / 1000, endSec: Math.round(hi * 1000) / 1000 });
  }
  out.sort((x, y) => x.startSec - y.startSec);
  const merged: SoundMute[] = [];
  for (const m of out) {
    const last = merged[merged.length - 1];
    if (last && m.startSec <= last.endSec) last.endSec = Math.max(last.endSec, m.endSec);
    else merged.push({ ...m });
  }
  return merged;
}

/** ffmpeg filter that silences the stretches (sample-exact, the rest untouched). */
export function muteFilter(mutes: SoundMute[]): string {
  if (!mutes.length) return 'anull';
  const cond = mutes.map((m) => `between(t,${m.startSec.toFixed(3)},${m.endSec.toFixed(3)})`).join('+');
  return `volume=enable='${cond}':volume=0`;
}

/** A music track is kept only when it holds sound (a host who played nothing records silence). */
export const MUSIC_SILENT_DB = -70;
export const musicIsSilent = (maxVolumeDb: number | null): boolean => maxVolumeDb === null || maxVolumeDb <= MUSIC_SILENT_DB;
