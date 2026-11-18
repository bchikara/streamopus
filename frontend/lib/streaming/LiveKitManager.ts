/**
 * LiveKitManager
 *
 * Single file replacing:
 *   lib/streaming/WebRTCStreamManager.ts    (1,326 lines)
 *   lib/streaming/MultiStreamManager.ts     (629 lines)
 *   lib/streaming/WebRTCReconnectionManager.ts (473 lines)
 *   lib/streaming/AdaptiveQualityManager.ts (501 lines)
 *   lib/streaming/StatsCollector.ts         (550 lines)
 *   lib/streaming/PublishingGuard.ts        (227 lines)
 *   lib/connection/ (9 files, 2,730 lines)
 *   lib/webrtc/ (2 files, 446 lines)
 *
 * LiveKit handles: reconnection, adaptive quality, simulcast, participant management,
 * data channels, and network stats — all built-in, zero custom code needed.
 */

import { apiOrigin } from '@/lib/api-config';
import { readStudioSound } from '@/lib/prefs/studioSound';
import {
  Room,
  RoomEvent,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication,
  Track,
  LocalTrackPublication,
  LocalVideoTrack,
  LocalAudioTrack,
  createLocalVideoTrack,
  createLocalAudioTrack,
  createLocalScreenTracks,
  VideoPresets,
  ConnectionQuality,
  ConnectionState,
  ParticipantEvent,
  Participant,
  RoomConnectOptions,
} from 'livekit-client';
// The effects library (MediaPipe segmentation) loads only when someone turns
// an effect on, not with every studio page.
import type { BackgroundProcessorWrapper } from '@livekit/track-processors';
const processors = () => import('@livekit/track-processors');

export type StreamType = 'camera' | 'screen' | 'audio';

export interface ParticipantStream {
  participantId: string;
  identity: string;
  /** Display name from the LiveKit token (what the person typed or their account name). */
  name: string;
  /** Role the server put in the token metadata; null when absent. */
  role: 'host' | 'producer' | 'guest' | null;
  cameraStream: MediaStream | null;
  screenStream: MediaStream | null;
  audioStream: MediaStream | null;
  connectionQuality: ConnectionQuality;
  isSpeaking: boolean;
  isCameraEnabled: boolean;
  isMicEnabled: boolean;
}

function readRole(metadata: string | undefined): ParticipantStream['role'] {
  if (!metadata) return null;
  try {
    const role: unknown = (JSON.parse(metadata) as { role?: unknown }).role;
    return role === 'host' || role === 'producer' || role === 'guest' ? role : null;
  } catch {
    return null;
  }
}

/** Should this client receive `identity`'s audio or video? */
export type SubscriptionPolicy = (identity: string, kind: 'audio' | 'video') => boolean;

export interface LiveKitCallbacks {
  onParticipantJoined: (participant: ParticipantStream) => void;
  onParticipantLeft: (participantId: string) => void;
  onParticipantUpdated: (participant: ParticipantStream) => void;
  onConnectionStateChanged: (state: ConnectionState) => void;
  onConnectionQualityChanged: (participantId: string, quality: ConnectionQuality) => void;
  onError: (error: Error) => void;
  onLocalStreamsReady: (streams: { camera?: MediaStream; screen?: MediaStream; audio?: MediaStream }) => void;
  /** Fires when the screen-share track ends from outside our UI (browser "Stop sharing" button). */
  onLocalScreenShareEnded?: () => void;
  /** Fires when a local camera/mic track ends unexpectedly (permission revoked, device unplugged). */
  onLocalTrackEnded?: (source: 'camera' | 'microphone') => void;
}

export interface JoinOptions {
  roomName: string;
  /** Stable cross-refresh identifier (use userId). LiveKit room keys participants by this. */
  identity: string;
  /** Display name shown in UI. */
  participantName: string;
  enableCamera?: boolean;
  enableMicrophone?: boolean;
  videoQuality?: CaptureQuality;
  /** The camera and mic picked in the green room (null: the browser's default). */
  cameraId?: string | null;
  micId?: string | null;
}

export type CaptureQuality = '480p' | '720p' | '1080p' | '4k';

/**
 * The camera opens at the recording quality, so each person's local recording
 * is saved at that size (Riverside's model: record locally in full quality,
 * send the call lighter). The call's top layer is capped so a 4K camera does
 * not cost 4K upload; viewers' tiles pull the lower simulcast layers.
 */
const CALL_PUBLISH = {
  videoEncoding: { maxBitrate: 2_500_000, maxFramerate: 30 },
  simulcast: true,
  videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
};

const QUALITY_PRESETS = {
  '480p': VideoPresets.h540,
  '720p': VideoPresets.h720,
  '1080p': VideoPresets.h1080,
  '4k': VideoPresets.h2160,
};

export type BackgroundEffect =
  | { type: 'none' }
  | { type: 'blur'; radius?: number }
  | { type: 'virtual'; imageUrl: string }
  | { type: 'chroma'; chroma?: import('@/types/media').ChromaSettings };

export class LiveKitManager {
  private room: Room;
  private callbacks: LiveKitCallbacks;
  private localStreams: { camera?: MediaStream; screen?: MediaStream; audio?: MediaStream } = {};
  private participantStreams = new Map<string, ParticipantStream>();
  private apiBase: string;
  private backgroundProcessor: BackgroundProcessorWrapper | null = null;
  private chromaProcessor: import('@/lib/video/ChromaKeyProcessor').ChromaKeyProcessor | null = null;
  private currentBackgroundEffect: BackgroundEffect = { type: 'none' };
  // Retained for token refresh on long reconnects (token TTL can expire mid-outage).
  private joinContext: { roomName: string; identity: string; participantName: string; wsUrl: string } | null = null;
  /**
   * Which remote tracks to receive (backstage, lib/studio/routing.ts). Nothing
   * is received until a policy is set, so a backstage guest is never heard by
   * accident while the stage state is still arriving.
   */
  private policy: SubscriptionPolicy | null = null;

  /** What the camera and mic were opened with, for re-enables and rejoins. */
  private capture: { quality: CaptureQuality; cameraId: string | null; micId: string | null } = { quality: '1080p', cameraId: null, micId: null };

  constructor(callbacks: LiveKitCallbacks) {
    this.callbacks = callbacks;
    this.apiBase = this.resolveApiBase();

    this.room = new Room({
      adaptiveStream: true,        // auto-adjust quality based on bandwidth
      dynacast: true,              // only send layers that subscribers need
      reconnectPolicy: {
        nextRetryDelayInMs: ({ retryCount }) =>
          retryCount < 15 ? Math.min(1000 * Math.pow(2, retryCount), 30000) : null,
      },
    });

    this.attachRoomEvents();
  }

  private async fetchToken(roomName: string, identity: string, participantName: string): Promise<{ token: string; wsUrl: string }> {
    const res = await fetch(`${this.apiBase}/api/livekit/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ roomName, identity, name: participantName }),
    });
    if (!res.ok) throw new Error(`Token fetch failed: ${res.statusText}`);
    return res.json();
  }

  private async refreshTokenForReconnect(): Promise<void> {
    if (!this.joinContext) return;
    try {
      const { roomName, identity, participantName, wsUrl } = this.joinContext;
      const { token } = await this.fetchToken(roomName, identity, participantName);
      await this.room.prepareConnection(wsUrl, token);
    } catch (err) {
      // Non-fatal: LiveKit will retry with the existing token. If that token has expired
      // the reconnect fails and surfaces via Disconnected, which the UI already handles.
      this.callbacks.onError(err instanceof Error ? err : new Error(String(err)));
    }
  }

  async join(options: JoinOptions): Promise<void> {
    const { roomName, identity, participantName, enableCamera = true, enableMicrophone = true, videoQuality = '1080p', cameraId = null, micId = null } = options;
    this.capture = { quality: videoQuality, cameraId, micId };

    const { token, wsUrl } = await this.fetchToken(roomName, identity, participantName);
    this.joinContext = { roomName, identity, participantName, wsUrl };

    const connectOptions: RoomConnectOptions = {
      autoSubscribe: false,
    };

    await this.room.connect(wsUrl, token, connectOptions);
    this.applySubscriptionPolicy();

    if (enableCamera || enableMicrophone) {
      await this.publishCameraAndMic({ enableCamera, enableMicrophone, videoQuality, cameraId, micId });
    } else {
      // Still emit so the consumer can finalize isCameraOn/isMicOn UI state to false.
      this.callbacks.onLocalStreamsReady(this.localStreams);
    }
  }

  async publishCameraAndMic(options: {
    enableCamera?: boolean;
    enableMicrophone?: boolean;
    videoQuality?: CaptureQuality;
    cameraId?: string | null;
    micId?: string | null;
  }): Promise<void> {
    const { enableCamera = true, enableMicrophone = true, videoQuality = '1080p', cameraId = null, micId = null } = options;
    const preset = QUALITY_PRESETS[videoQuality];
    // Turning the camera back on later (setCameraEnabled) reuses these.
    this.room.options.videoCaptureDefaults = { ...this.room.options.videoCaptureDefaults, resolution: preset.resolution, ...(cameraId ? { deviceId: cameraId } : {}) };
    // Mic processing follows the person's Studio sound settings (Settings > Audio).
    this.room.options.audioCaptureDefaults = { ...this.room.options.audioCaptureDefaults, ...readStudioSound(), ...(micId ? { deviceId: micId } : {}) };
    this.room.options.publishDefaults = { ...this.room.options.publishDefaults, ...CALL_PUBLISH };

    // Publish mic first so it can be added to the camera MediaStream below.
    if (enableMicrophone) {
      const audioTrack = await createLocalAudioTrack({ ...readStudioSound(), ...(micId ? { deviceId: micId } : {}) });
      await this.room.localParticipant.publishTrack(audioTrack);
    }

    if (enableCamera) {
      const videoTrack = await createLocalVideoTrack({ resolution: preset.resolution, ...(cameraId ? { deviceId: cameraId } : {}) });
      await this.applyBackgroundProcessorIfNeeded(videoTrack);
      await this.room.localParticipant.publishTrack(videoTrack, CALL_PUBLISH);
    }

    this.rebuildLocalStreamsFromPublications();
    this.callbacks.onLocalStreamsReady(this.localStreams);
  }

  /**
   * Read current track publications and rebuild localStreams.camera / .audio.
   * Called after publish, reconnect, and toggle — anywhere the underlying tracks
   * may have changed. Preserves localStreams.screen (managed separately).
   */
  private rebuildLocalStreamsFromPublications(): void {
    const camPub = this.room.localParticipant.getTrackPublication(Track.Source.Camera);
    const micPub = this.room.localParticipant.getTrackPublication(Track.Source.Microphone);

    // A camera turned off keeps its publication with a stopped track; it is not a camera stream.
    const camTrack = camPub && !camPub.isMuted ? camPub.track?.mediaStreamTrack : undefined;
    const videoMst = camTrack && camTrack.readyState === 'live' ? camTrack : undefined;
    const audioMst = micPub?.track?.mediaStreamTrack;

    if (audioMst) {
      this.localStreams.audio = new MediaStream([audioMst]);
    } else {
      delete this.localStreams.audio;
    }

    if (videoMst) {
      const tracks: MediaStreamTrack[] = [videoMst];
      if (audioMst) tracks.push(audioMst);
      this.localStreams.camera = new MediaStream(tracks);
    } else {
      delete this.localStreams.camera;
    }
  }

  async publishScreen(): Promise<void> {
    const screenTracks = await createLocalScreenTracks({ audio: true });

    for (const track of screenTracks) {
      await this.room.localParticipant.publishTrack(track);
    }

    const screenStream = new MediaStream(
      screenTracks.map((t) => t.mediaStreamTrack)
    );
    this.localStreams.screen = screenStream;
    this.callbacks.onLocalStreamsReady(this.localStreams);

    // Detect when the user clicks the browser's "Stop sharing" UI (track ends externally).
    const videoTrack = screenTracks.find((t) => t.kind === Track.Kind.Video);
    if (videoTrack?.mediaStreamTrack) {
      const mst = videoTrack.mediaStreamTrack;
      const onExternalEnd = () => {
        mst.removeEventListener('ended', onExternalEnd);
        this.unpublishScreen().catch((err) => {
          // Ignore — unpublish may race with disconnect on session end.
          void err;
        });
        this.callbacks.onLocalScreenShareEnded?.();
      };
      mst.addEventListener('ended', onExternalEnd);
    }
  }

  async unpublishScreen(): Promise<void> {
    const screenPub = this.room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
    const screenAudioPub = this.room.localParticipant.getTrackPublication(Track.Source.ScreenShareAudio);

    if (screenPub?.track) await this.room.localParticipant.unpublishTrack(screenPub.track as LocalVideoTrack);
    if (screenAudioPub?.track) await this.room.localParticipant.unpublishTrack(screenAudioPub.track as LocalAudioTrack);

    delete this.localStreams.screen;
    this.callbacks.onLocalStreamsReady(this.localStreams);
  }

  async toggleCamera(enabled: boolean): Promise<void> {
    await this.room.localParticipant.setCameraEnabled(enabled);
    if (enabled) {
      const cameraPub = this.room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (cameraPub?.track) {
        await this.applyBackgroundProcessorIfNeeded(cameraPub.track as LocalVideoTrack);
      }
    }
    this.rebuildLocalStreamsFromPublications();
    this.callbacks.onLocalStreamsReady(this.localStreams);
  }

  /** Reopen the camera at a new recording quality (not during a take: the recorder holds the old track). */
  async setCaptureQuality(quality: CaptureQuality): Promise<void> {
    this.capture.quality = quality;
    const preset = QUALITY_PRESETS[quality];
    this.room.options.videoCaptureDefaults = { ...this.room.options.videoCaptureDefaults, resolution: preset.resolution };
    const track = this.room.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
    if (track && !track.isMuted) {
      await track.restartTrack({ resolution: preset.resolution, ...(this.capture.cameraId ? { deviceId: this.capture.cameraId } : {}) });
    }
    this.rebuildLocalStreamsFromPublications();
    this.callbacks.onLocalStreamsReady(this.localStreams);
  }

  /** Switch to another camera or mic (not during a take, for the same reason). */
  async switchDevice(kind: 'camera' | 'microphone', deviceId: string): Promise<void> {
    if (kind === 'camera') {
      this.capture.cameraId = deviceId;
      this.room.options.videoCaptureDefaults = { ...this.room.options.videoCaptureDefaults, deviceId };
      await this.room.switchActiveDevice('videoinput', deviceId);
    } else {
      this.capture.micId = deviceId;
      this.room.options.audioCaptureDefaults = { ...this.room.options.audioCaptureDefaults, deviceId };
      await this.room.switchActiveDevice('audioinput', deviceId);
    }
    this.rebuildLocalStreamsFromPublications();
    this.callbacks.onLocalStreamsReady(this.localStreams);
  }

  async setBackgroundEffect(effect: BackgroundEffect): Promise<void> {
    this.currentBackgroundEffect = effect;

    const cameraPub = this.room.localParticipant.getTrackPublication(Track.Source.Camera);
    const videoTrack = cameraPub?.track as LocalVideoTrack | undefined;

    // GREEN SCREEN — our own WebGL processor (not gated behind the WASM/MediaPipe
    // support check, which only covers BackgroundProcessor). Mutually exclusive
    // with blur/virtual, so tear down the AI processor first.
    if (effect.type === 'chroma') {
      if (videoTrack && this.backgroundProcessor) { await videoTrack.stopProcessor().catch(() => {}); }
      this.backgroundProcessor = null;
      const cfg = { ...effect.chroma, backgroundUrl: effect.chroma?.backgroundUrl ?? null };
      if (this.chromaProcessor) {
        await this.chromaProcessor.update(cfg);
      } else {
        const { ChromaKeyProcessor } = await import('@/lib/video/ChromaKeyProcessor');
        this.chromaProcessor = new ChromaKeyProcessor(cfg);
        if (videoTrack) await videoTrack.setProcessor(this.chromaProcessor as never);
      }
      return;
    }

    // Leaving chroma → tear it down before any AI processor work.
    if (this.chromaProcessor) {
      if (videoTrack) { await videoTrack.stopProcessor().catch(() => {}); }
      try { await this.chromaProcessor.destroy(); } catch { /* ignore */ }
      this.chromaProcessor = null;
    }

    const { BackgroundProcessor, supportsBackgroundProcessors } = await processors();
    if (effect.type !== 'none' && !supportsBackgroundProcessors()) {
      throw new Error('Background processors are not supported in this browser');
    }

    if (effect.type === 'none') {
      if (videoTrack && this.backgroundProcessor) {
        await videoTrack.stopProcessor();
      }
      this.backgroundProcessor = null;
      return;
    }

    if (!this.backgroundProcessor) {
      this.backgroundProcessor = BackgroundProcessor(
        effect.type === 'blur'
          ? { mode: 'background-blur', blurRadius: effect.radius ?? 10 }
          : { mode: 'virtual-background', imagePath: effect.imageUrl },
      );
      if (videoTrack) await videoTrack.setProcessor(this.backgroundProcessor);
      return;
    }

    // Processor already exists — switchTo avoids reinitialization flicker
    await this.backgroundProcessor.switchTo(
      effect.type === 'blur'
        ? { mode: 'background-blur', blurRadius: effect.radius ?? 10 }
        : { mode: 'virtual-background', imagePath: effect.imageUrl },
    );

    if (videoTrack && !videoTrack.getProcessor()) {
      await videoTrack.setProcessor(this.backgroundProcessor);
    }
  }

  getBackgroundEffect(): BackgroundEffect {
    return this.currentBackgroundEffect;
  }

  private async applyBackgroundProcessorIfNeeded(track: LocalVideoTrack): Promise<void> {
    if (this.currentBackgroundEffect.type === 'none') return;

    // Chroma key re-applies on a fresh track (e.g. after reconnect/republish).
    if (this.currentBackgroundEffect.type === 'chroma') {
      const cfg = { ...this.currentBackgroundEffect.chroma, backgroundUrl: this.currentBackgroundEffect.chroma?.backgroundUrl ?? null };
      const { ChromaKeyProcessor } = await import('@/lib/video/ChromaKeyProcessor');
      this.chromaProcessor = new ChromaKeyProcessor(cfg);
      await track.setProcessor(this.chromaProcessor as never);
      return;
    }

    const { BackgroundProcessor, supportsBackgroundProcessors } = await processors();
    if (!supportsBackgroundProcessors()) return;
    if (!this.backgroundProcessor) {
      this.backgroundProcessor = BackgroundProcessor(
        this.currentBackgroundEffect.type === 'blur'
          ? { mode: 'background-blur', blurRadius: this.currentBackgroundEffect.radius ?? 10 }
          : { mode: 'virtual-background', imagePath: this.currentBackgroundEffect.imageUrl },
      );
    }
    await track.setProcessor(this.backgroundProcessor);
  }

  async toggleMicrophone(enabled: boolean): Promise<void> {
    await this.room.localParticipant.setMicrophoneEnabled(enabled);
    this.rebuildLocalStreamsFromPublications();
    this.callbacks.onLocalStreamsReady(this.localStreams);
  }

  getLocalStreams() {
    return this.localStreams;
  }

  getParticipants(): ParticipantStream[] {
    return Array.from(this.participantStreams.values());
  }

  /** Replace the receive policy and apply it to every remote track now. */
  setSubscriptionPolicy(policy: SubscriptionPolicy): void {
    this.policy = policy;
    this.applySubscriptionPolicy();
  }

  private applySubscriptionPolicy(): void {
    this.room.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => this.applyPolicyTo(p, pub)));
  }

  private applyPolicyTo(participant: RemoteParticipant, pub: RemoteTrackPublication): void {
    const kind = pub.kind === Track.Kind.Audio ? 'audio' : 'video';
    // Scene sources (`src:` tracks) are for the stream renderer only; people in the call never need them.
    const want = !pub.trackName.startsWith('src:') && (this.policy ? this.policy(participant.identity, kind) : false);
    if (pub.isDesired !== want) pub.setSubscribed(want);
  }

  getRoom(): Room {
    return this.room;
  }

  async leave(): Promise<void> {
    await this.room.disconnect();
    this.localStreams = {};
    this.participantStreams.clear();
  }

  destroy(): void {
    this.room.disconnect();
  }

  private attachRoomEvents(): void {
    const room = this.room;

    room.on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) => {
      this.callbacks.onConnectionStateChanged(state);
    });

    room.on(RoomEvent.ParticipantConnected, (participant: RemoteParticipant) => {
      const ps = this.buildParticipantStream(participant);
      this.participantStreams.set(participant.identity, ps);
      this.callbacks.onParticipantJoined(ps);
      this.attachParticipantEvents(participant);
    });

    room.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
      this.participantStreams.delete(participant.identity);
      this.callbacks.onParticipantLeft(participant.identity);
    });

    room.on(RoomEvent.TrackPublished, (pub: RemoteTrackPublication, participant: RemoteParticipant) => {
      this.applyPolicyTo(participant, pub);
    });

    room.on(RoomEvent.TrackSubscriptionStatusChanged, (_pub: RemoteTrackPublication, _status: unknown, participant: RemoteParticipant) => {
      this.updateParticipantStream(participant);
    });

    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _pub: RemoteTrackPublication, participant: RemoteParticipant) => {
      this.updateParticipantStream(participant);
    });

    room.on(RoomEvent.TrackUnsubscribed, (_track: RemoteTrack, _pub: RemoteTrackPublication, participant: RemoteParticipant) => {
      this.updateParticipantStream(participant);
    });

    room.on(RoomEvent.TrackMuted, (_pub, participant: Participant) => {
      if (participant instanceof RemoteParticipant) this.updateParticipantStream(participant);
    });

    room.on(RoomEvent.TrackUnmuted, (_pub, participant: Participant) => {
      if (participant instanceof RemoteParticipant) this.updateParticipantStream(participant);
    });

    room.on(RoomEvent.ConnectionQualityChanged, (quality: ConnectionQuality, participant: Participant) => {
      this.callbacks.onConnectionQualityChanged(participant.identity, quality);
    });

    room.on(RoomEvent.Disconnected, () => {
      this.callbacks.onConnectionStateChanged(ConnectionState.Disconnected);
    });

    room.on(RoomEvent.Reconnecting, () => {
      this.callbacks.onConnectionStateChanged(ConnectionState.Reconnecting);
      // The original join token has a finite TTL. On a long outage it may expire before
      // reconnect succeeds; pre-fetch a fresh one so the handshake has valid credentials.
      void this.refreshTokenForReconnect();
    });

    room.on(RoomEvent.Reconnected, () => {
      this.callbacks.onConnectionStateChanged(ConnectionState.Connected);
      // LiveKit re-publishes tracks on reconnect — refresh the MediaStream
      // wrappers so the UI's self-view unfreezes.
      this.rebuildLocalStreamsFromPublications();
      this.callbacks.onLocalStreamsReady(this.localStreams);
    });

    // LocalTrackPublished fires after reconnect republish too (and on initial publish);
    // catches any race where Reconnected fires before tracks are restored.
    room.on(RoomEvent.LocalTrackPublished, (pub: LocalTrackPublication) => {
      this.rebuildLocalStreamsFromPublications();
      this.callbacks.onLocalStreamsReady(this.localStreams);
      this.watchLocalTrackEnd(pub);
    });

    room.on(RoomEvent.LocalTrackUnpublished, () => {
      this.rebuildLocalStreamsFromPublications();
      this.callbacks.onLocalStreamsReady(this.localStreams);
    });

    room.on(RoomEvent.MediaDevicesError, (e: Error) => {
      this.callbacks.onError(e);
    });
  }

  // Detect a local camera/mic track dying outside our control (permission revoked,
  // device unplugged). Screen-share end is handled separately in publishScreen().
  private watchLocalTrackEnd(pub: LocalTrackPublication): void {
    const source = pub.source;
    if (source !== Track.Source.Camera && source !== Track.Source.Microphone) return;
    const mst = pub.track?.mediaStreamTrack;
    if (!mst) return;
    const uiSource = source === Track.Source.Camera ? 'camera' : 'microphone';
    const onEnded = () => {
      mst.removeEventListener('ended', onEnded);
      this.rebuildLocalStreamsFromPublications();
      this.callbacks.onLocalStreamsReady(this.localStreams);
      this.callbacks.onLocalTrackEnded?.(uiSource);
    };
    mst.addEventListener('ended', onEnded);
  }

  private attachParticipantEvents(participant: RemoteParticipant): void {
    participant.on(ParticipantEvent.IsSpeakingChanged, () => {
      this.updateParticipantStream(participant);
    });
  }

  private updateParticipantStream(participant: RemoteParticipant): void {
    const ps = this.buildParticipantStream(participant);
    this.participantStreams.set(participant.identity, ps);
    this.callbacks.onParticipantUpdated(ps);
  }

  private buildParticipantStream(participant: RemoteParticipant): ParticipantStream {
    const cameraPub = participant.getTrackPublication(Track.Source.Camera);
    const screenPub = participant.getTrackPublication(Track.Source.ScreenShare);
    const micPub = participant.getTrackPublication(Track.Source.Microphone);

    const toMediaStream = (pub: RemoteTrackPublication | undefined): MediaStream | null => {
      // After an unsubscribe LiveKit can keep the old track object (live, but no
      // data). Only a subscribed track counts, so stale audio is never played.
      if (!pub?.track || !pub.isSubscribed) return null;
      const mediaTrack = (pub.track as RemoteTrack).mediaStreamTrack;
      if (!mediaTrack) return null;
      return new MediaStream([mediaTrack]);
    };

    return {
      participantId: participant.identity,
      identity: participant.identity,
      name: participant.name || participant.identity,
      role: readRole(participant.metadata),
      cameraStream: toMediaStream(cameraPub),
      screenStream: toMediaStream(screenPub),
      audioStream: toMediaStream(micPub),
      connectionQuality: participant.connectionQuality,
      isSpeaking: participant.isSpeaking,
      // On means published and not muted. (`isEnabled` is this viewer's own subscription switch: it stayed true
      // for a muted person, so any later update showed a muted guest as unmuted again.)
      isCameraEnabled: cameraPub ? !cameraPub.isMuted : false,
      isMicEnabled: micPub ? !micPub.isMuted : false,
    };
  }

  private resolveApiBase(): string {
    return apiOrigin();
  }
}
