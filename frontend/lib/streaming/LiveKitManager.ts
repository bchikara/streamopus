/**
 * LiveKitManager: the studio's single WebRTC runtime. LiveKit handles
 * reconnection, adaptive quality, simulcast, participants, data channels and
 * network stats.
 */

import { apiOrigin } from '@/lib/api-config';
import { attachMicProcessing, micCapture } from '@/lib/audio/liveDsp/micProcessing';
import { IdentityChangedError, MeetingFullError } from '@/lib/studio/identityGuard';
import { RoomConnectError, asError } from './joinErrors';
import { readPhoto, readRole } from '@/lib/studio/participantMeta';
import { CALL_PUBLISH, captureResolution, type CaptureFps, type CaptureQuality } from './captureSize';
import {
  DisconnectReason,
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
  ConnectionQuality,
  ConnectionState,
  ParticipantEvent,
  Participant,
  RoomConnectOptions,
} from 'livekit-client';
// The effects pipeline loads its heavy parts (MediaPipe) only when an effect is on.
import { CameraEffectController } from '@/lib/video/CameraEffectController';
import { pickRecordedCameraTrack, type BackgroundEffect } from '@/lib/video/cameraEffects';
import type { CameraLook } from '@/lib/video/cameraLook';
import { keepStream, sameParticipantView, streamForTrack } from './trackStream';
import { SubscriptionControl, type SubscriptionPolicy } from './subscriptions';
import { ownerOfPhone } from '@/lib/phoneCamera/identity';
import { extraScreenNumber, primaryScreenPub, screenVideoPubs } from './extraScreens';

export type { BackgroundEffect } from '@/lib/video/cameraEffects';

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
  /** Their second and third screen shares (lib/streaming/extraScreens.ts), in order. */ extraScreens: MediaStream[];
  audioStream: MediaStream | null;
  connectionQuality: ConnectionQuality;
  isSpeaking: boolean;
  isCameraEnabled: boolean;
  isMicEnabled: boolean;
  /** The photo their tile shows while the camera is off (server-written metadata, lib/studio/participantMeta). */
  photo: string | null;
}

export type { SubscriptionPolicy, VideoLayer } from './subscriptions';

export interface LiveKitCallbacks {
  onParticipantJoined: (participant: ParticipantStream) => void;
  onParticipantLeft: (participantId: string) => void;
  onParticipantUpdated: (participant: ParticipantStream) => void;
  onConnectionStateChanged: (state: ConnectionState) => void;
  onConnectionQualityChanged: (participantId: string, quality: ConnectionQuality) => void;
  onError: (error: Error) => void;
  onLocalStreamsReady: (streams: LocalStreams) => void;
  /** A background effect could not start and the camera carries on plain: one calm line for the person. */
  onEffectFallback?: (message: string) => void;
  /** Fires when the screen-share track ends from outside our UI (browser "Stop sharing" button). */
  onLocalScreenShareEnded?: () => void;
  /** The camera or mic could not start at join; the call stays connected without it (lib/streaming/joinErrors.ts). */
  onDeviceFailed?: (source: 'camera' | 'microphone', error: Error) => void;
  /** Fires when a local camera/mic track ends unexpectedly (permission revoked, device unplugged). */
  onLocalTrackEnded?: (source: 'camera' | 'microphone') => void;
  /** The same account joined the room from another window; this one must not retry. */
  onReplaced?: () => void;
  /** A refreshed token answered for another account (signed in elsewhere in this browser). */
  onIdentityChanged?: () => void;
}

export interface LocalStreams {
  camera?: MediaStream;
  screen?: MediaStream;
  audio?: MediaStream;
  /** What the local recorder takes for the camera: the processed picture, or the original with "Record my original camera". */
  cameraRecord?: MediaStream;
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
  frameRate?: CaptureFps;
  /** The camera and mic picked in the green room (null: the browser's default). */
  cameraId?: string | null;
  micId?: string | null;
}

export type { CaptureQuality, CaptureFps } from './captureSize';

export class LiveKitManager {
  private room: Room;
  private callbacks: LiveKitCallbacks;
  private localStreams: LocalStreams = {};
  private participantStreams = new Map<string, ParticipantStream>();
  private apiBase: string;
  private readonly effects: CameraEffectController;
  private recordOriginal = false;
  // Retained for token refresh on long reconnects (token TTL can expire mid-outage).
  private joinContext: { roomName: string; identity: string; participantName: string; wsUrl: string } | null = null;
  /** Which remote tracks to receive (backstage rules, or a large meeting's plan): lib/streaming/subscriptions.ts. */
  private readonly subs: SubscriptionControl;

  /** What the camera and mic were opened with, for re-enables and rejoins. */
  private capture: { quality: CaptureQuality; fps: CaptureFps; cameraId: string | null; micId: string | null } = { quality: '1080p', fps: 30, cameraId: null, micId: null };

  constructor(callbacks: LiveKitCallbacks) {
    this.callbacks = callbacks;
    this.effects = new CameraEffectController({
      keepTrackStable: true,
      // Before publish there is nothing to show yet; publishing itself rebuilds the streams.
      onOutputChanged: () => { if (this.effects.isAttachedTo(this.cameraTrack())) this.refreshLocalStreams(); },
      onFallback: (message) => this.callbacks.onEffectFallback?.(message),
    });
    this.apiBase = this.resolveApiBase();

    this.room = new Room({
      adaptiveStream: true,        // auto-adjust quality based on bandwidth
      dynacast: true,              // only send layers that subscribers need
      reconnectPolicy: {
        nextRetryDelayInMs: ({ retryCount }) =>
          retryCount < 15 ? Math.min(1000 * Math.pow(2, retryCount), 30000) : null,
      },
    });

    this.subs = new SubscriptionControl(this.room, () => this.joinContext?.identity);
    this.attachRoomEvents();
  }

  private async fetchToken(roomName: string, identity: string, participantName: string): Promise<{ token: string; wsUrl: string }> {
    const res = await fetch(`${this.apiBase}/api/livekit/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ roomName, identity, name: participantName }),
    });
    if (res.status === 403) {
      const refusal = await res.clone().json().catch(() => null) as { code?: unknown } | null;
      if (refusal?.code === 'meeting-full') throw new MeetingFullError();
    }
    if (!res.ok) throw new Error(`Token fetch failed: ${res.statusText}`);
    const body: { token: string; wsUrl: string; identity?: string } = await res.json();
    // The browser's account changed in another tab: joining would arrive as that other person.
    if (body.identity && body.identity !== identity) throw new IdentityChangedError();
    return body;
  }

  private async refreshTokenForReconnect(): Promise<void> {
    if (!this.joinContext) return;
    try {
      const { roomName, identity, participantName, wsUrl } = this.joinContext;
      const { token } = await this.fetchToken(roomName, identity, participantName);
      await this.room.prepareConnection(wsUrl, token);
    } catch (err) {
      // Another account now: stop instead of reconnecting as the old one.
      if (err instanceof IdentityChangedError) { this.callbacks.onIdentityChanged?.(); void this.room.disconnect(); return; }
      // Non-fatal: LiveKit retries with the existing token; an expired one surfaces via Disconnected.
      this.callbacks.onError(err instanceof Error ? err : new Error(String(err)));
    }
  }

  async join(options: JoinOptions): Promise<void> {
    const { roomName, identity, participantName, enableCamera = true, enableMicrophone = true, videoQuality = '1080p', frameRate = 30, cameraId = null, micId = null } = options;
    this.capture = { quality: videoQuality, fps: frameRate, cameraId, micId };

    let wsUrl = '';
    try {
      const got = await this.fetchToken(roomName, identity, participantName);
      wsUrl = got.wsUrl;
      this.joinContext = { roomName, identity, participantName, wsUrl };
      const connectOptions: RoomConnectOptions = { autoSubscribe: false };
      await this.room.connect(wsUrl, got.token, connectOptions);
    } catch (err) {
      if (err instanceof IdentityChangedError || err instanceof MeetingFullError) throw err;
      throw new RoomConnectError(asError(err), wsUrl);
    }
    this.subs.applyAll();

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
    const resolution = captureResolution(videoQuality, this.capture.fps);
    // Turning the camera back on later (setCameraEnabled) reuses these.
    this.room.options.videoCaptureDefaults = { ...this.room.options.videoCaptureDefaults, resolution, ...(cameraId ? { deviceId: cameraId } : {}) };
    // Capture follows Studio sound (Settings > Audio) and the live chain's rules (lib/audio/liveDsp/settings.ts).
    this.room.options.audioCaptureDefaults = { ...this.room.options.audioCaptureDefaults, ...micCapture(micId) };
    this.room.options.publishDefaults = { ...this.room.options.publishDefaults, ...CALL_PUBLISH };
    // A device that fails to start never fails the join (lib/streaming/joinErrors.ts): the call stays
    // connected with that device off, and a notice offers Try again. Mic first: it joins the camera's stream.
    if (enableMicrophone) await this.tryDevice('microphone', () => this.publishMic(micId));
    if (enableCamera) await this.tryDevice('camera', () => this.publishCamera(resolution, cameraId));

    this.refreshLocalStreams();
  }

  private async tryDevice(source: 'camera' | 'microphone', start: () => Promise<void>): Promise<void> {
    try { await start(); } catch (err) { this.callbacks.onDeviceFailed?.(source, asError(err)); }
  }

  private async publishMic(micId: string | null): Promise<void> {
    const audioTrack = await createLocalAudioTrack(micCapture(micId));
    try {
      await this.room.localParticipant.publishTrack(audioTrack);
    } catch (err) { audioTrack.stop(); throw err; }
    // Live processing waits for the page's audio to run (a click): it never holds up the camera behind it.
    void attachMicProcessing(audioTrack, () => this.refreshLocalStreams()).catch(() => undefined);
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
      this.localStreams.audio = keepStream(this.localStreams.audio, [audioMst]);
    } else {
      delete this.localStreams.audio;
    }

    if (videoMst) {
      // The same stream objects while the tracks are the same (keepStream): a mute must not reload the picture.
      const withSound = (video: MediaStreamTrack, was?: MediaStream) => keepStream(was, audioMst ? [video, audioMst] : [video]);
      this.localStreams.camera = withSound(videoMst, this.localStreams.camera);
      const original = camPub?.track && this.effects.isAttachedTo(camPub.track as LocalVideoTrack) ? this.effects.originalTrack() : null;
      const recorded = pickRecordedCameraTrack(videoMst, original, this.recordOriginal) ?? videoMst;
      this.localStreams.cameraRecord = recorded === videoMst ? this.localStreams.camera : withSound(recorded, this.localStreams.cameraRecord);
    } else {
      delete this.localStreams.camera;
      delete this.localStreams.cameraRecord;
    }
  }

  private cameraTrack(): LocalVideoTrack | undefined {
    return this.room.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
  }

  private refreshLocalStreams(): void { this.rebuildLocalStreamsFromPublications(); this.callbacks.onLocalStreamsReady(this.localStreams); }

  /** Open the camera, put the effect on it, then publish: nobody ever sees the raw picture first. */
  private async publishCamera(resolution = captureResolution(this.capture.quality, this.capture.fps), cameraId = this.capture.cameraId): Promise<void> {
    const videoTrack = await createLocalVideoTrack({ resolution, ...(cameraId ? { deviceId: cameraId } : {}) });
    try {
      await this.effects.attach(videoTrack);
      await this.room.localParticipant.publishTrack(videoTrack, CALL_PUBLISH);
    } catch (err) {
      // A camera opened but never published is closed again, so it does not stay busy (light on) for the retry.
      videoTrack.stop();
      throw err;
    }
  }

  async publishScreen(): Promise<void> {
    const screenTracks = await createLocalScreenTracks({ audio: true });

    for (const track of screenTracks) await this.room.localParticipant.publishTrack(track);

    const screenStream = new MediaStream(screenTracks.map((t) => t.mediaStreamTrack));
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
    const screenPub = primaryScreenPub(this.room.localParticipant);
    const screenAudioPub = primaryScreenPub(this.room.localParticipant, Track.Source.ScreenShareAudio);

    if (screenPub?.track) await this.room.localParticipant.unpublishTrack(screenPub.track as LocalVideoTrack);
    if (screenAudioPub?.track) await this.room.localParticipant.unpublishTrack(screenAudioPub.track as LocalAudioTrack);

    delete this.localStreams.screen;
    this.callbacks.onLocalStreamsReady(this.localStreams);
  }

  async toggleCamera(enabled: boolean): Promise<void> {
    const existing = this.room.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
    if (enabled && !existing) {
      // First camera of the call (joined with it off): open and process it ourselves before publishing.
      await this.publishCamera();
    } else {
      // A muted camera restarts with its processor still on (LiveKit restarts the processor with the track).
      await this.room.localParticipant.setCameraEnabled(enabled);
      if (enabled && existing) await this.effects.attach(existing);
    }
    this.refreshLocalStreams();
  }

  /** Reopen the camera at a new recording quality and rate (not during a take: the recorder holds the old track). */
  async setCaptureQuality(quality: CaptureQuality, fps: CaptureFps = this.capture.fps): Promise<void> {
    this.capture.quality = quality;
    this.capture.fps = fps;
    const resolution = captureResolution(quality, fps);
    this.room.options.videoCaptureDefaults = { ...this.room.options.videoCaptureDefaults, resolution };
    const track = this.room.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
    if (track && !track.isMuted) {
      await track.restartTrack({ resolution, ...(this.capture.cameraId ? { deviceId: this.capture.cameraId } : {}) });
    }
    this.refreshLocalStreams();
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
    this.refreshLocalStreams();
  }

  /** Safe before join: the effect is then applied to the camera before it is first published. */
  async setBackgroundEffect(effect: BackgroundEffect): Promise<void> {
    await this.effects.setEffect(effect);
  }

  /** Colour, look and touch up (lib/video/cameraLook.ts); safe before join, like the effect. */
  async setCameraLook(look: CameraLook): Promise<void> {
    await this.effects.setLook(look);
  }

  getBackgroundEffect(): BackgroundEffect {
    return this.effects.current;
  }

  /** "Record my original camera": the local recording takes the camera without the effect. */
  setRecordOriginal(on: boolean): void {
    if (this.recordOriginal === on) return;
    this.recordOriginal = on;
    this.refreshLocalStreams();
  }

  async toggleMicrophone(enabled: boolean): Promise<void> {
    await this.room.localParticipant.setMicrophoneEnabled(enabled);
    const mic = this.room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
    if (enabled && mic instanceof LocalAudioTrack) await attachMicProcessing(mic, () => this.refreshLocalStreams());
    this.refreshLocalStreams();
  }

  getLocalStreams() {
    return this.localStreams;
  }

  getParticipants(): ParticipantStream[] {
    return Array.from(this.participantStreams.values());
  }

  /** Replace the receive policy and apply it to every remote track now. */
  setSubscriptionPolicy(policy: SubscriptionPolicy): void {
    this.subs.setPolicy(policy);
  }

  /** Scene sources (`src:` tracks): only their pictures, only from this person, only while a program view needs them. */
  setSceneSourceFeed(identity: string | null): void {
    this.subs.setSceneSourceFeed(identity);
  }

  getRoom(): Room {
    return this.room;
  }

  async leave(): Promise<void> {
    await this.room.disconnect();
    await this.effects.release();
    this.localStreams = {};
    this.participantStreams.clear();
  }

  destroy(): void {
    void this.room.disconnect();
    void this.effects.release();
  }

  private attachRoomEvents(): void {
    const room = this.room;

    room.on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) => {
      this.callbacks.onConnectionStateChanged(state);
    });

    room.on(RoomEvent.ParticipantConnected, (participant: RemoteParticipant) => {
      // A phone used as someone's camera is never a participant tile (lib/phoneCamera/usePhoneCameras.ts reads it).
      if (ownerOfPhone(participant.identity)) return;
      const ps = this.buildParticipantStream(participant);
      this.participantStreams.set(participant.identity, ps);
      this.callbacks.onParticipantJoined(ps);
      this.attachParticipantEvents(participant);
    });

    room.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
      if (ownerOfPhone(participant.identity)) return;
      this.participantStreams.delete(participant.identity);
      this.callbacks.onParticipantLeft(participant.identity);
    });

    room.on(RoomEvent.TrackPublished, (pub: RemoteTrackPublication, participant: RemoteParticipant) => {
      this.subs.applyTo(participant, pub);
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

    // A role change or a new photo rewrites the metadata.
    room.on(RoomEvent.ParticipantMetadataChanged, (_old, participant: Participant) => {
      if (participant instanceof RemoteParticipant) this.updateParticipantStream(participant);
    });

    room.on(RoomEvent.ConnectionQualityChanged, (quality: ConnectionQuality, participant: Participant) => {
      this.callbacks.onConnectionQualityChanged(participant.identity, quality);
    });

    room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      if (reason === DisconnectReason.DUPLICATE_IDENTITY) this.callbacks.onReplaced?.();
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
    // The camera itself, not the effect's output: an unplugged camera ends the original track.
    const camera = source === Track.Source.Camera && this.effects.isAttachedTo(pub.track as LocalVideoTrack);
    const mst = (camera ? this.effects.originalTrack() : null) ?? pub.track?.mediaStreamTrack;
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
    if (ownerOfPhone(participant.identity)) return;
    const ps = this.buildParticipantStream(participant);
    const before = this.participantStreams.get(participant.identity);
    this.participantStreams.set(participant.identity, ps);
    // Speaking changes fire several times a second while people talk; the studio re-renders only when what it shows changed.
    if (sameParticipantView(before, ps)) return;
    this.callbacks.onParticipantUpdated(ps);
  }

  private buildParticipantStream(participant: RemoteParticipant): ParticipantStream {
    const cameraPub = participant.getTrackPublication(Track.Source.Camera);
    const [screenPub, ...extraPubs] = screenVideoPubs<RemoteTrackPublication>(participant);
    const micPub = participant.getTrackPublication(Track.Source.Microphone);

    const toMediaStream = (pub: RemoteTrackPublication | undefined): MediaStream | null => {
      // After an unsubscribe LiveKit can keep the old track object (live, but no
      // data). Only a subscribed track counts, so stale audio is never played.
      if (!pub?.track || !pub.isSubscribed) return null;
      const mediaTrack = (pub.track as RemoteTrack).mediaStreamTrack;
      if (!mediaTrack) return null;
      return streamForTrack(mediaTrack);
    };

    return {
      participantId: participant.identity,
      identity: participant.identity,
      name: participant.name || participant.identity,
      role: readRole(participant.metadata),
      photo: readPhoto(participant.metadata),
      cameraStream: toMediaStream(cameraPub),
      screenStream: extraScreenNumber(screenPub?.trackName) === null ? toMediaStream(screenPub) : null,
      extraScreens: (extraScreenNumber(screenPub?.trackName) === null ? extraPubs : [screenPub, ...extraPubs]).map(toMediaStream).filter((s): s is MediaStream => Boolean(s)),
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
