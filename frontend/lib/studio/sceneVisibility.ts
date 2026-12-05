/**
 * When scenes matter in the live studio (owner decision studio-scenes-when-needed,
 * 2026-11-24). A scene only changes something when a composed picture is being
 * made: a live stream, or the finished-show recording (backend
 * services/programRecording.ts). A plain take saves each person's own tracks and
 * an idle call shows nobody a scene, so the Stream view toggle, the Scenes tab,
 * the scene chip and "Send to air" stay out of the way then. Choosing a setup
 * to go live with counts as preparing a stream. Guests never see scenes.
 */

export type StudioRole = 'host' | 'producer' | 'guest';

export interface SceneVisibilityInput {
  role: StudioRole;
  /** A stream is really going out (useLiveStatus). */
  live: boolean;
  /** "Also save the finished show" is on (and the session is not audio only). */
  programRecording: boolean;
  /** The host picked a setup for this session (session.live), i.e. is preparing to stream. */
  setupChosen: boolean;
  /** The session has a scene to show at all. */
  hasScene: boolean;
  /** A take is recording right now (the finished show is only made while one runs). */
  recording: boolean;
  /** "Plan the stream" was opened from More to prepare scenes ahead. */
  planning: boolean;
  /** The on-air scene was edited while on air. */
  pending: boolean;
}

export interface SceneVisibility {
  /** People / Stream view switch above the stage. */
  streamToggle: boolean;
  /**
   * The chosen scene is really going out: a live stream, or the finished show
   * recording while a take runs. Until then the scene is labelled "Ready",
   * never "On air" (studio roles audit #3; OBS says Program until you stream,
   * StreamYard and Restream show LIVE only while broadcasting).
   */
  onAir: boolean;
  /** The Scenes tab in the side rail (scene hotkeys follow it). */
  scenesTab: boolean;
  /** "Plan the stream" in the More menu, while the tab is hidden. */
  planInMore: boolean;
  /** The "Send to air" prompt: only when viewers or the finished show really see the scene. */
  sendToAir: boolean;
}

const HIDDEN: SceneVisibility = { streamToggle: false, onAir: false, scenesTab: false, planInMore: false, sendToAir: false };

export function sceneVisibility(i: SceneVisibilityInput): SceneVisibility {
  if (i.role === 'guest') return HIDDEN;
  const composing = i.live || i.programRecording;
  const matters = composing || i.setupChosen;
  return {
    streamToggle: matters && i.hasScene,
    onAir: i.hasScene && (i.live || (i.programRecording && i.recording)),
    scenesTab: matters || i.planning,
    planInMore: !matters && !i.planning,
    sendToAir: composing && i.hasScene && i.pending,
  };
}
