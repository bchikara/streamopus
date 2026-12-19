import { randomUUID } from 'crypto';
import { sanitizeLayer, type Layer } from './sceneSchema';
import { cleanKey, type ChromaKey } from './background';
import { cleanMask, type ShapeMask } from './shapeMask';
import { anchoredAt, isKept } from './editSounds';
import { sanitizeCaptions, type EditCaptions } from './captionSchema';
import { fitMotions, sanitizeMotion, type OverlayMotion } from './overlayMotion';
import { sanitizeBySource, sanitizePicture, sanitizeZooms } from './pictureSchema';
import type { EditZoom, PersonPicture, Picture } from './picture';
import { sanitizeLook, sanitizeTransitions, type EditTransition, type TransitionLook } from './editTransitions';
import { clampFreeze, clampSpeed, editedLength } from './clipTime';
import { MAX_KEY_GAIN, MAX_VOLUME_KEYS, type VolumeKey } from './clipGain';
import { cleanAmount, sanitizeVoice, type VoiceFx } from './voiceFx';
import { sanitizeDuckDb, sanitizeMix, type PersonMix } from './mix';
import { sanitizeImageLook, sanitizeKeys, type ImageLook, type OverlayKey } from './keyframes';
import { EVERYONE, MAX_ANGLES, type EditAngle } from './angles';
import { sanitizeCamOffsets, type CamOffsets } from './camOffsets';
import { cleanTileKeys, type TileKeys } from './tileKeys';

/**
 * The video editor's document (EditDoc v1), stored in Edit.timeline.
 * An edit never changes the take: it says which parts of it are kept and in
 * what order, how people are shown and heard, and what is added on top.
 * Everything the editor sends goes through `sanitizeEditDoc` before it is
 * saved: times are kept inside the take, numbers are finite and rounded to a
 * millisecond, unknown keys are dropped, and added media must be Cue's own
 * asset address or https (the same rule as scene media).
 */

export const EDIT_FORMATS = ['landscape', 'portrait', 'square'] as const;
export const LAYOUT_KINDS = ['grid', 'speaker', 'solo', 'split', 'pip', 'screen'] as const;
export const LOUDNESS = ['off', '-14', '-16'] as const;

/**
 * `speed` (0.25-4), `reverse` (picture only) and `hold` (a freeze frame of the moment `start`, `end` equal to it,
 * held `hold` seconds, silent) are only stored when used (utils/clipTime.ts), so an edit without them hashes as before.
 * `audio`: the clip's own sound (utils/clipGain.ts); absent when untouched.
 */
export interface EditClip {
  id: string; start: number; end: number; speed?: number; reverse?: boolean; hold?: number; audio?: ClipAudio; /** Fit or Fill and Ken Burns of an image clip (utils/keyframes.ts); freeze-frame clips only, absent when untouched. */ image?: ImageLook;
  /** A copy that plays a stretch of the take again; it never counts as keeping that stretch (frontend lib/edit/clipCopy.ts). */ repeat?: boolean;
  /** On a `hold` clip: a lifted clip's place, nothing shown or heard (services/export/planTimeline.ts). */ gap?: boolean;
}
/**
 * Volume 0..2 on everyone heard in the clip, fades at its edges (EDITED seconds), `detached` when its sound plays from a row of its own,
 * `keys`: volume points [SOURCE seconds, multiplier] (utils/clipGain.ts), absent when there are none.
 */
export interface ClipAudio { volume?: number; fadeIn?: number; fadeOut?: number; detached?: boolean; keys?: VolumeKey[] }
export interface EditPerson {
  hidden?: boolean; muted?: boolean; volume?: number;
  /** Colour and framing of their camera and shared screen (utils/picture.ts); absent when untouched. */ camera?: Picture; screen?: Picture;
  /** Per added source (its recording id): settings used there instead of `camera`/`screen`. */ bySource?: Record<string, PersonPicture>;
  /** Voice EQ preset and noise gate (utils/voiceFx.ts); absent when untouched. */ voice?: VoiceFx;
  /** Pan, three-band EQ and compressor (utils/mix.ts); absent when untouched. */ mix?: PersonMix;
  /** Keyframes on their camera and screen tiles (utils/tileKeys.ts); absent when there are none. */ tileKeys?: TileKeys;
}
export interface EditLayout { id: string; at: number; kind: (typeof LAYOUT_KINDS)[number]; focus?: string }
/** `enter`/`exit`: entry and exit animations (utils/overlayMotion.ts), kept within the span. */
export interface EditOverlay {
  id: string; start: number; end: number; layer: Layer; enter?: OverlayMotion; exit?: OverlayMotion;
  /** Keyframes on its own clock (utils/keyframes.ts); absent when there are none. */ keys?: OverlayKey[];
  /** Image and video layers: a shape mask inside the layer's box (utils/shapeMask.ts). */ mask?: ShapeMask;
  /** Video layers: a chroma key (utils/background.ts); the export keys the decoded frames (services/export/overlayMedia.ts). */ key?: ChromaKey;
}
export interface EditSound {
  id: string; src: string; name: string; at: number; start: number; end: number; volume: number;
  fadeIn?: number; fadeOut?: number; duck?: boolean;
  /** Music, a sound effect or a voiceover recorded in the editor (the editor's defaults differ; a voice counts as speech in the mix). */ kind?: 'music' | 'effect' | 'voice';
  /** A voiceover that replaces what the people say while it plays: their sound is muted under it (services/export/planAudio.ts quietRanges). */ replace?: boolean;
  /** Kept with this SOURCE moment: `at` follows it through cuts (utils/editSounds.ts anchoredAt). */ anchor?: number;
  /** Present while muted (volume 0): the volume it returns to. */ unmuteTo?: number;
  /** A detached clip sound (`src` TAKE_SOUND): the clip it came from. */ clip?: string;
  /** Volume points [seconds on the clock of `start`/`end`, multiplier] (utils/clipGain.ts rowKeys); absent when there are none. */ keys?: VolumeKey[];
}
/**
 * `src` of a sound that is the take's own voices (a clip's detached sound): `start`/`end` are SOURCE
 * seconds inside one source, everyone in it heard with their person mix (services/export/planClipAudio.ts).
 */
export const TAKE_SOUND = 'take';
export interface EditDoc {
  v: 1;
  format: (typeof EDIT_FORMATS)[number];
  /** What is kept, in playback order, in SOURCE seconds of the take. A cut is a gap between clips. */
  clips: EditClip[];
  /** Per person, keyed by participantId. */
  people: Record<string, EditPerson>;
  /** Layout over time, anchored to SOURCE time: applies from `at` until the next entry. */
  layouts: EditLayout[];
  /** A scene layer shown between two SOURCE times. */
  overlays: EditOverlay[];
  /** Added sound, placed on EDITED time. */
  sounds: EditSound[];
  /** Look, fixes and hidden words (utils/captionSchema.ts). */
  captions: EditCaptions;
  /**
   * `enhance`: sound clean-up on each voice (services/cleanSound/); `enhanceLevel`: how strong, light when absent;
   * `enhanceAmount`: the strength 0..100 in tens (0 = as recorded), set by the editor's slider, used instead of `enhanceLevel` when present.
   * `enhanceMode`: 'studio' for Studio sound (services/cleanSound/studio.ts: the fuller chain, 60 by default); absent = noise removal only.
   * `duckDb`: how far ducked sounds go down under speech (utils/mix.ts); absent for the automatic ducking.
   */
  audio: { loudness: (typeof LOUDNESS)[number]; enhance?: boolean; enhanceLevel?: 'light' | 'strong'; enhanceAmount?: number; enhanceMode?: 'studio'; duckDb?: number };
  /**
   * Other takes and added files of the same show that clips play from (absent when there are none).
   * SOURCE time is one axis for every source: the edit's own take sits at 0 and each added source at
   * its own slot `at` (a multiple of SOURCE_STRIDE), so a clip, an overlay, a layout change, a caption
   * fix or a sound kept with a moment all name a moment of one source by one number. `dur` is the
   * source's length, set by the server.
   */
  sources?: EditSourceRef[];
  /** Punch-ins: a zoom on a stretch of SOURCE time (utils/picture.ts); absent when there are none. */
  zooms?: EditZoom[];
  /** Multicam switches, anchored to SOURCE time (utils/angles.ts); absent when there are none, so an old edit hashes as before. */
  angles?: EditAngle[];
  /** Per camera file (track id): seconds its picture plays later than recorded (utils/camOffsets.ts); absent when none. */
  camOffsets?: CamOffsets;
  /** Transitions at cuts (utils/editTransitions.ts), one per clip they lead into; absent when there are none. */
  transitions?: EditTransition[];
  /** The transition "Add" and "Apply to all" use, when the user chose one (else a 0.5 s cross dissolve). */
  transitionDefault?: TransitionLook;
  /**
   * The edit's own markers, anchored to SOURCE time (frontend lib/edit/markers.ts); absent until the
   * first marker change (the take's studio marks are shown instead), so an old edit hashes as before.
   */
  markers?: EditMarker[];
  /** The export preset the edit was set up for (an edit template, utils/editTemplateSchema.ts); the export sheet starts from it. Absent unless set. */
  exportPreset?: (typeof EXPORT_PRESETS)[number];
}
/** The export sheet's one-click presets (frontend lib/edit/exportOptions.ts PRESETS). */
export const EXPORT_PRESETS = ['youtube', 'vertical', 'square', 'podcast'] as const;
export const MARKER_COLORS = ['lime', 'red', 'orange', 'blue', 'purple', 'grey'] as const;
/** `sponsor`: this marker is where a sponsor read sits; posts of an export carrying one get the paid partnership line (services/money/sponsors.ts). */
export interface EditMarker { id: string; at: number; label: string; color?: (typeof MARKER_COLORS)[number]; sponsor?: true }
export const MAX_MARKERS = 500;
export interface EditSourceRef { id: string; at: number; dur: number }

/** Where added sources sit on the source axis: slot k starts at k * SOURCE_STRIDE seconds (longer than any source may be). */
export const SOURCE_STRIDE = 100000;
export const MAX_SOURCES = 50;

export type SanitizedEdit = { ok: true; doc: EditDoc } | { ok: false; message: string };

export const MAX_CLIPS = 2000;
export const MAX_OVERLAYS = 200;
export const MAX_SOUNDS = 50;
export const MAX_LAYOUTS = 500;
export const MAX_PEOPLE = 100;
export const MIN_CLIP_SEC = 0.05;
/** The longest a gap may be (frontend lib/edit/doc.ts MAX_GAP_SEC). */
export const MAX_GAP_SEC = 14400;
/** The longest an edit may run (added sounds are placed on edited time, which clips can repeat). */
const MAX_EDITED_SEC = 24 * 3600;
const MAX_FADE_SEC = 30;

type Raw = Record<string, unknown>;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (n: number, min: number, max: number) => round3(Math.min(max, Math.max(min, n)));
const oneOf = <T extends string>(v: unknown, options: readonly T[], dflt: T): T => (options.includes(v as T) ? (v as T) : dflt);
const PERSON_ID = /^[0-9a-f]{24}$/i;

/** Keeps a short id, makes one when it is missing, malformed or already used in the same list. */
function idMaker(): (v: unknown) => string {
  const used = new Set<string>();
  return (v) => {
    let id = typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : '';
    while (!id || used.has(id)) id = randomUUID().slice(0, 8);
    used.add(id);
    return id;
  };
}

function soundSrc(v: unknown): string {
  const s = typeof v === 'string' ? v.slice(0, 500) : '';
  return /^\/api\/setups\/assets\/[\w.-]+$/.test(s) || /^https:\/\/\S+$/.test(s) ? s : '';
}

/** A [start, end] pair kept inside [0, max] and at least the shortest clip long, or null. */
function span(startRaw: unknown, endRaw: unknown, max: number): { start: number; end: number } | null {
  if (!finite(startRaw) || !finite(endRaw)) return null;
  const start = clamp(startRaw, 0, max);
  const end = clamp(endRaw, 0, max);
  return round3(end - start) >= MIN_CLIP_SEC ? { start, end } : null;
}

/** A stretch of the source axis one source covers. */
export interface SourceRange { id: string | null; at: number; end: number }

/** A clip's speed and direction, only when they are not the plain 1x forwards. */
function timing(item: Raw): Pick<EditClip, 'speed' | 'reverse'> {
  const speed = finite(item.speed) ? clampSpeed(item.speed) : 1;
  return { ...(speed !== 1 ? { speed } : {}), ...(item.reverse === true ? { reverse: true } : {}) };
}

/** A freeze frame: one moment of a source (held inside it) and how long it holds. */
function freeze(item: Raw, ranges: SourceRange[], id: string): EditClip | null {
  if (!finite(item.start) || !finite(item.hold)) return null;
  const r = ranges.find((x) => (item.start as number) >= x.at - 0.0005 && (item.start as number) <= x.end) ?? ((item.start as number) < 0 ? ranges[0] : undefined);
  if (!r) return null;
  const at = clamp(item.start, r.at, r.end);
  if (item.gap === true) return { id, start: at, end: at, hold: round3(clamp(item.hold, MIN_CLIP_SEC, MAX_GAP_SEC)), gap: true };
  const image = sanitizeImageLook(item.image);
  return { id, start: at, end: at, hold: clampFreeze(item.hold), ...(image ? { image } : {}) };
}

/** Each clip lies inside one source: the one its start is in, its end held to that source's end. */
function clips(raw: unknown[], ranges: SourceRange[]): EditClip[] {
  const id = idMaker();
  const out: EditClip[] = [];
  for (const item of raw) {
    if (isObject(item) && item.hold !== undefined) {
      const f = freeze(item, ranges, id(item.id));
      if (f) out.push(f);
      continue;
    }
    if (!isObject(item) || !finite(item.start) || !finite(item.end)) continue;
    // A start before 0 belongs to the take (held to 0 below), as it always has.
    const r = ranges.find((x) => (item.start as number) >= x.at - 0.0005 && (item.start as number) < x.end) ?? ((item.start as number) < 0 ? ranges[0] : undefined);
    if (!r) continue;
    const start = clamp(item.start, r.at, r.end);
    const end = clamp(item.end, r.at, r.end);
    const audio = clipAudio(item.audio, r.at, r.end);
    if (round3(end - start) >= MIN_CLIP_SEC) out.push({ id: id(item.id), start, end, ...timing(item), ...(audio ? { audio } : {}), ...(item.repeat === true ? { repeat: true } : {}) });
  }
  return out;
}

/** A clip's sound settings with defaults left out; undefined when untouched, so an old edit is stored (and hashed) as before. */
function clipAudio(raw: unknown, min: number, max: number): ClipAudio | undefined {
  if (!isObject(raw)) return undefined;
  const out: ClipAudio = {};
  if (finite(raw.volume) && Math.abs(raw.volume - 1) > 0.0005) out.volume = clamp(raw.volume, 0, 2);
  if (finite(raw.fadeIn) && raw.fadeIn > 0.0005) out.fadeIn = clamp(raw.fadeIn, 0, MAX_FADE_SEC);
  if (finite(raw.fadeOut) && raw.fadeOut > 0.0005) out.fadeOut = clamp(raw.fadeOut, 0, MAX_FADE_SEC);
  if (raw.detached === true) out.detached = true;
  const keys = volumeKeys(raw.keys, min, max);
  if (keys) out.keys = keys;
  return Object.keys(out).length ? out : undefined;
}

/**
 * Volume points as stored: finite [time, multiplier] pairs, the time held to `min`..`max` and rounded to a
 * millisecond, the multiplier to 0..MAX_KEY_GAIN, in time order, one per time (the last given wins), at most
 * MAX_VOLUME_KEYS. Undefined when none are left, so an item without points is stored (and hashed) as before.
 */
export function volumeKeys(raw: unknown, min: number, max: number): VolumeKey[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const byTime = new Map<number, number>();
  for (const k of raw.slice(0, MAX_VOLUME_KEYS * 2)) {
    if (!Array.isArray(k) || !finite(k[0]) || !finite(k[1])) continue;
    byTime.set(round3(Math.min(max, Math.max(min, k[0]))), clamp(k[1], 0, MAX_KEY_GAIN));
  }
  const out = [...byTime.entries()].sort((a, b) => a[0] - b[0]).slice(0, MAX_VOLUME_KEYS).map(([t, g]): VolumeKey => [t, g]);
  return out.length ? out : undefined;
}

/**
 * The added sources the server vouched for (`known`: recording id to length, already checked to be the
 * caller's and of the same show), each at a slot of its own. Anything else is dropped, and with it the
 * clips that played from it.
 */
function sourceRefs(raw: unknown, known: ReadonlyMap<string, number>, mainId: string | undefined): EditSourceRef[] {
  const out: EditSourceRef[] = [];
  for (const item of list(raw).slice(0, MAX_SOURCES)) {
    if (!isObject(item) || typeof item.id !== 'string' || !finite(item.at)) continue;
    const dur = known.get(item.id);
    const slot = Math.round(item.at / SOURCE_STRIDE);
    if (dur === undefined || dur < MIN_CLIP_SEC || dur >= SOURCE_STRIDE || item.id === mainId || slot < 1 || slot > MAX_SOURCES) continue;
    if (Math.abs(item.at - slot * SOURCE_STRIDE) > 0.001 || out.some((s) => s.id === item.id || s.at === slot * SOURCE_STRIDE)) continue;
    out.push({ id: item.id, at: slot * SOURCE_STRIDE, dur: round3(dur) });
  }
  return out;
}

/** The end of the last source on the source axis. */
const extentOf = (ranges: SourceRange[]): number => ranges[ranges.length - 1].end;

/** The edit's own take and each added source as stretches of the source axis. */
export function sourceRanges(duration: number, sources: ReadonlyArray<EditSourceRef> | undefined): SourceRange[] {
  return [{ id: null, at: 0, end: duration }, ...(sources ?? []).map((s) => ({ id: s.id, at: s.at, end: round3(s.at + s.dur) }))];
}

const enhanceAmountOf = (raw: unknown): { enhanceAmount?: number } => { const n = cleanAmount(raw); return n === undefined ? {} : { enhanceAmount: n }; };
const duckOf = (raw: unknown): { duckDb?: number } => { const db = sanitizeDuckDb(raw); return db === undefined ? {} : { duckDb: db }; };

function people(raw: unknown, extent: number): Record<string, EditPerson> {
  const out: Record<string, EditPerson> = {};
  if (!isObject(raw)) return out;
  for (const [key, value] of Object.entries(raw).slice(0, MAX_PEOPLE)) {
    if (!PERSON_ID.test(key) || !isObject(value)) continue;
    const p: EditPerson = {};
    if (typeof value.hidden === 'boolean') p.hidden = value.hidden;
    if (typeof value.muted === 'boolean') p.muted = value.muted;
    if (finite(value.volume)) p.volume = clamp(value.volume, 0, 2);
    const camera = sanitizePicture(value.camera);
    const screen = sanitizePicture(value.screen, 'screen');
    const bySource = sanitizeBySource(value.bySource);
    if (camera) p.camera = camera;
    if (screen) p.screen = screen;
    if (bySource) p.bySource = bySource;
    const tileKeys = cleanTileKeys(value.tileKeys, extent);
    if (tileKeys) p.tileKeys = tileKeys;
    const voice = sanitizeVoice(value.voice);
    if (voice) p.voice = voice;
    const mix = sanitizeMix(value.mix);
    if (mix) p.mix = mix;
    out[key.toLowerCase()] = p;
  }
  return out;
}

function layouts(raw: unknown[], duration: number): EditLayout[] {
  const id = idMaker();
  const out: EditLayout[] = [];
  for (const item of raw) {
    if (!isObject(item) || !LAYOUT_KINDS.includes(item.kind as EditLayout['kind'])) continue;
    const focus = typeof item.focus === 'string' && PERSON_ID.test(item.focus) ? item.focus.toLowerCase() : undefined;
    out.push({ id: id(item.id), at: clamp(finite(item.at) ? item.at : 0, 0, duration), kind: item.kind as EditLayout['kind'], ...(focus ? { focus } : {}) });
  }
  // Array.sort is stable: entries at the same time keep the order they were sent in.
  out.sort((a, b) => a.at - b.at);
  return out.length ? out : [{ id: id(undefined), at: 0, kind: 'grid' }];
}

function overlays(raw: unknown[], duration: number): EditOverlay[] {
  const id = idMaker();
  const out: EditOverlay[] = [];
  for (const item of raw) {
    if (!isObject(item)) continue;
    const s = span(item.start, item.end, duration);
    const layer = sanitizeLayer(item.layer);
    if (!s || !layer) continue;
    const motions = fitMotions(sanitizeMotion(item.enter, layer.type), sanitizeMotion(item.exit, layer.type), s.end - s.start);
    const keys = sanitizeKeys(item.keys, MAX_EDITED_SEC);
    const masked = layer.type === 'image' || layer.type === 'video' ? cleanMask(item.mask) : undefined;
    const key = layer.type === 'video' ? cleanKey(item.key) : undefined;
    out.push({ id: id(item.id), ...s, layer, ...motions, ...(keys ? { keys } : {}), ...(masked ? { mask: masked } : {}), ...(key ? { key } : {}) });
  }
  return out;
}

/** A detached clip sound's SOURCE range, held inside the one source its start is in. */
function takeSpan(item: Raw, ranges: SourceRange[]): { start: number; end: number } | null {
  if (!finite(item.start) || !finite(item.end)) return null;
  const r = ranges.find((x) => (item.start as number) >= x.at - 0.0005 && (item.start as number) < x.end);
  if (!r) return null;
  const start = clamp(item.start as number, r.at, r.end);
  const end = clamp(item.end as number, r.at, r.end);
  return round3(end - start) >= MIN_CLIP_SEC ? { start, end } : null;
}

function sounds(raw: unknown[], duration: number, kept: EditClip[], ranges: SourceRange[]): EditSound[] {
  const id = idMaker();
  const out: EditSound[] = [];
  for (const item of raw) {
    if (!isObject(item)) continue;
    const take = item.src === TAKE_SOUND;
    const src = take ? TAKE_SOUND : soundSrc(item.src);
    const s = take ? takeSpan(item, ranges) : span(item.start, item.end, MAX_EDITED_SEC);
    if (!src || !s) continue;
    const sound: EditSound = {
      id: id(item.id), src, name: typeof item.name === 'string' ? item.name.trim().slice(0, 120) : '',
      at: clamp(finite(item.at) ? item.at : 0, 0, MAX_EDITED_SEC), ...s,
      volume: clamp(finite(item.volume) ? item.volume : 1, 0, 2),
    };
    if (finite(item.fadeIn)) sound.fadeIn = clamp(item.fadeIn, 0, MAX_FADE_SEC);
    if (finite(item.fadeOut)) sound.fadeOut = clamp(item.fadeOut, 0, MAX_FADE_SEC);
    // A detached clip sound is speech: never lowered under itself, no music/effect/voice kind.
    if (typeof item.duck === 'boolean' && !take) sound.duck = item.duck;
    if ((item.kind === 'music' || item.kind === 'effect' || item.kind === 'voice') && !take) sound.kind = item.kind;
    if (sound.kind === 'voice' && item.replace === true) sound.replace = true;
    if (take && typeof item.clip === 'string' && /^[\w-]{1,40}$/.test(item.clip)) sound.clip = item.clip;
    if (finite(item.anchor)) {
      sound.anchor = clamp(item.anchor, 0, duration);
      // A detached clip sound whose picture was cut away keeps its place (utils/editSounds.ts isKept).
      if (!take || isKept(kept, sound.anchor)) sound.at = anchoredAt(kept, sound.anchor);
    }
    if (sound.volume === 0 && finite(item.unmuteTo)) sound.unmuteTo = clamp(item.unmuteTo, 0, 2);
    const keys = volumeKeys(item.keys, 0, take ? extentOf(ranges) : MAX_EDITED_SEC);
    if (keys) sound.keys = keys;
    out.push(sound);
  }
  return out;
}


/** Transitions and the default one, only when present, so an edit without them is stored (and hashed) as before. */
function transitionKeys(input: Raw, kept: EditClip[]): Pick<EditDoc, 'transitions' | 'transitionDefault'> {
  const transitions = sanitizeTransitions(input.transitions, kept);
  const look = sanitizeLook(input.transitionDefault);
  return { ...(transitions.length ? { transitions } : {}), ...(look ? { transitionDefault: look } : {}) };
}

/**
 * Multicam switches, only when there are some: held to the source axis, a camera's track id or EVERYONE,
 * in time order, one per moment (the last sent wins), no switch repeating the one before it.
 */
function withAngles(raw: unknown, extent: number): { angles?: EditAngle[] } {
  if (!Array.isArray(raw)) return {};
  const id = idMaker();
  const byAt = new Map<number, EditAngle>();
  for (const item of raw.slice(0, MAX_ANGLES)) {
    if (!isObject(item) || !finite(item.at) || typeof item.cam !== 'string') continue;
    const cam = item.cam === EVERYONE ? EVERYONE : PERSON_ID.test(item.cam) ? item.cam.toLowerCase() : '';
    if (!cam) continue;
    const at = clamp(item.at, 0, extent);
    byAt.set(at, { id: id(item.id), at, cam });
  }
  const out: EditAngle[] = [];
  for (const a of [...byAt.values()].sort((x, y) => x.at - y.at)) if (out.length ? out[out.length - 1].cam !== a.cam : a.cam !== EVERYONE) out.push(a);
  return out.length ? { angles: out } : {};
}

/** Camera sync offsets, only when there are some (so an edit without them hashes as before). */
function camOffsetsOf(raw: unknown): { camOffsets?: CamOffsets } {
  const camOffsets = sanitizeCamOffsets(raw);
  return camOffsets ? { camOffsets } : {};
}

/** Punch-ins, only when there are some (so an edit without them hashes as before). */
function withZooms(raw: unknown, extent: number): { zooms?: EditZoom[] } {
  const zooms = sanitizeZooms(raw, extent);
  return zooms.length ? { zooms } : {};
}

/**
 * Markers, only when the editor sent a list (an empty list is kept: every marker was deleted, so the
 * take's studio marks are no longer shown either). Held to the source axis, named, up to MAX_MARKERS.
 */
function withMarkers(raw: unknown, extent: number): { markers?: EditMarker[] } {
  if (!Array.isArray(raw)) return {};
  const id = idMaker();
  const out: EditMarker[] = [];
  for (const item of raw.slice(0, MAX_MARKERS)) {
    if (!isObject(item) || !finite(item.at)) continue;
    const label = typeof item.label === 'string' ? item.label.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    const color = oneOf(item.color, MARKER_COLORS, 'lime');
    out.push({ id: id(item.id), at: clamp(item.at, 0, extent), label: label || 'Marker', ...(color !== 'lime' ? { color } : {}), ...(item.sponsor === true ? { sponsor: true as const } : {}) });
  }
  out.sort((a, b) => a.at - b.at);
  return { markers: out };
}

/**
 * A clean EditDoc from whatever the editor sent, or a plain reason when it
 * cannot be used (not an object, no usable clip, more items than an edit may
 * hold). Never throws. `sourceDuration` is the take's length in seconds;
 * `known` the added sources the caller may use (services/editSources.ts),
 * `mainId` the edit's own take.
 */
export function sanitizeEditDoc(input: unknown, sourceDuration: number, known: ReadonlyMap<string, number> = new Map(), mainId?: string): SanitizedEdit {
  try {
    if (!isObject(input)) return { ok: false, message: 'The edit is not readable.' };
    if (!finite(sourceDuration) || sourceDuration < MIN_CLIP_SEC) return { ok: false, message: 'This take has nothing to edit yet.' };
    const duration = round3(sourceDuration);
    if (list(input.clips).length > MAX_CLIPS) return { ok: false, message: `An edit can hold up to ${MAX_CLIPS} clips.` };
    if (list(input.overlays).length > MAX_OVERLAYS) return { ok: false, message: `An edit can hold up to ${MAX_OVERLAYS} added layers.` };
    if (list(input.sounds).length > MAX_SOUNDS) return { ok: false, message: `An edit can hold up to ${MAX_SOUNDS} added sounds.` };
    if (list(input.layouts).length > MAX_LAYOUTS) return { ok: false, message: `An edit can hold up to ${MAX_LAYOUTS} layout changes.` };

    const added = sourceRefs(input.sources, known, mainId);
    const ranges = sourceRanges(duration, added);
    // Everything anchored to source time may sit in any source: held to the end of the last one.
    const extent = ranges[ranges.length - 1].end;
    const kept = clips(list(input.clips), ranges);
    if (kept.length === 0) return { ok: false, message: 'Keep at least one part of the take.' };
    const audio = isObject(input.audio) ? input.audio : {};
    const doc: EditDoc = {
      v: 1,
      format: oneOf(input.format, EDIT_FORMATS, 'landscape'),
      clips: kept,
      people: people(input.people, extent),
      layouts: layouts(list(input.layouts), extent),
      overlays: overlays(list(input.overlays), extent),
      sounds: sounds(list(input.sounds), extent, kept, ranges),
      captions: sanitizeCaptions(input.captions, extent),
      audio: { loudness: oneOf(audio.loudness, LOUDNESS, '-16'), ...(typeof audio.enhance === 'boolean' ? { enhance: audio.enhance } : {}), ...(audio.enhanceLevel === 'light' || audio.enhanceLevel === 'strong' ? { enhanceLevel: audio.enhanceLevel } : {}), ...enhanceAmountOf(audio.enhanceAmount), ...(audio.enhanceMode === 'studio' ? { enhanceMode: 'studio' as const } : {}), ...duckOf(audio.duckDb) },
      // Only present when used, so an edit of one take is stored (and hashed) exactly as before.
      ...(added.length ? { sources: added } : {}),
      ...withZooms(input.zooms, extent),
      ...withAngles(input.angles, extent),
      ...camOffsetsOf(input.camOffsets),
      ...transitionKeys(input, kept),
      ...withMarkers(input.markers, extent),
      ...(EXPORT_PRESETS.includes(input.exportPreset as (typeof EXPORT_PRESETS)[number]) ? { exportPreset: input.exportPreset as (typeof EXPORT_PRESETS)[number] } : {}),
    };
    return { ok: true, doc };
  } catch {
    return { ok: false, message: 'The edit is not readable.' };
  }
}

/**
 * The canvas a new edit starts in, from the shape of the take's cameras as shown (screens left out): upright
 * when every camera is upright, square when every one is square, else wide. A phone video held upright opens
 * in 9:16, as CapCut and iMovie start a project in the first clip's shape. Unknown sizes count as wide.
 */
export function canvasFor(cameras: Array<{ width?: number; height?: number }>): EditDoc['format'] {
  const known = cameras.filter((c) => finite(c.width) && finite(c.height) && (c.width as number) > 0 && (c.height as number) > 0);
  if (known.length === 0) return 'landscape';
  const ratios = known.map((c) => (c.width as number) / (c.height as number));
  if (ratios.every((r) => r < 0.9)) return 'portrait';
  if (ratios.every((r) => r >= 0.9 && r <= 1.1)) return 'square';
  return 'landscape';
}

/** A new edit: the whole take in one clip, everyone in a grid, captions off, in the take's own shape. */
export function defaultEditDoc(sourceDuration: number, format: EditDoc['format'] = 'landscape'): SanitizedEdit {
  return sanitizeEditDoc({ format, clips: [{ start: 0, end: sourceDuration }], layouts: [{ at: 0, kind: 'grid' }] }, sourceDuration);
}

/** How long the edit plays: the kept parts added up, each at its speed (freeze frames for their hold). */
export function editedDuration(doc: Pick<EditDoc, 'clips'>): number {
  return round3(doc.clips.reduce((sum, c) => sum + editedLength(c), 0));
}
