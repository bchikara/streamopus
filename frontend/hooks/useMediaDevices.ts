'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

export interface MediaDeviceInfo {
  deviceId: string;
  label: string;
  kind: MediaDeviceKind;
}

export interface MediaPermissionState {
  camera: 'granted' | 'denied' | 'prompt';
  microphone: 'granted' | 'denied' | 'prompt';
}

export interface MediaDevicesState {
  cameras: MediaDeviceInfo[];
  microphones: MediaDeviceInfo[];
  speakers: MediaDeviceInfo[];
  selectedCamera: string | null;
  selectedMicrophone: string | null;
  selectedSpeaker: string | null;
  cameraEnabled: boolean;
  microphoneEnabled: boolean;
  stream: MediaStream | null;
  permissions: MediaPermissionState;
  isLoading: boolean;
  error: string | null;
}

const STORAGE_KEYS = {
  CAMERA: 'opus_preferred_camera',
  MICROPHONE: 'opus_preferred_microphone',
  SPEAKER: 'opus_preferred_speaker',
  HEADPHONES: 'opus_using_headphones',
};

export function useMediaDevices() {
  const [state, setState] = useState<MediaDevicesState>({
    cameras: [],
    microphones: [],
    speakers: [],
    selectedCamera: null,
    selectedMicrophone: null,
    selectedSpeaker: null,
    cameraEnabled: true,
    microphoneEnabled: true,
    stream: null,
    permissions: {
      camera: 'prompt',
      microphone: 'prompt',
    },
    isLoading: true,
    error: null,
  });

  const streamRef = useRef<MediaStream | null>(null);

  // Load saved preferences from localStorage
  const loadPreferences = useCallback(() => {
    if (typeof window === 'undefined') return {};

    return {
      camera: localStorage.getItem(STORAGE_KEYS.CAMERA),
      microphone: localStorage.getItem(STORAGE_KEYS.MICROPHONE),
      speaker: localStorage.getItem(STORAGE_KEYS.SPEAKER),
    };
  }, []);

  // Save preferences to localStorage
  const savePreference = useCallback((key: string, deviceId: string) => {
    if (typeof window === 'undefined') return;
    localStorage.setItem(key, deviceId);
  }, []);

  // Enumerate all available media devices
  const enumerateDevices = useCallback(async () => {
    try {
      // Check if mediaDevices API is available (requires HTTPS on non-localhost)
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        throw new Error(
          'Media devices API not available. Please access via HTTPS or localhost.'
        );
      }

      const devices = await navigator.mediaDevices.enumerateDevices();
      const preferences = loadPreferences();

      const cameras = devices
        .filter((d) => d.kind === 'videoinput')
        .map((d) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${devices.filter((x) => x.kind === 'videoinput').indexOf(d) + 1}`,
          kind: d.kind,
        }));

      const microphones = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${devices.filter((x) => x.kind === 'audioinput').indexOf(d) + 1}`,
          kind: d.kind,
        }));

      const speakers = devices
        .filter((d) => d.kind === 'audiooutput')
        .map((d) => ({
          deviceId: d.deviceId,
          label: d.label || `Speaker ${devices.filter((x) => x.kind === 'audiooutput').indexOf(d) + 1}`,
          kind: d.kind,
        }));

      // Select default or preferred devices
      const selectedCamera =
        preferences.camera && cameras.find((c) => c.deviceId === preferences.camera)
          ? preferences.camera
          : cameras[0]?.deviceId || null;

      const selectedMicrophone =
        preferences.microphone && microphones.find((m) => m.deviceId === preferences.microphone)
          ? preferences.microphone
          : microphones[0]?.deviceId || null;

      const selectedSpeaker =
        preferences.speaker && speakers.find((s) => s.deviceId === preferences.speaker)
          ? preferences.speaker
          : speakers[0]?.deviceId || null;

      setState((prev) => ({
        ...prev,
        cameras,
        microphones,
        speakers,
        selectedCamera,
        selectedMicrophone,
        selectedSpeaker,
        isLoading: false,
      }));

      return { cameras, microphones, speakers };
    } catch (error: any) {
      console.error('Error enumerating devices:', error);
      setState((prev) => ({
        ...prev,
        error: 'Failed to enumerate media devices',
        isLoading: false,
      }));
      return null;
    }
  }, [loadPreferences]);

  // Check permissions status
  const checkPermissions = useCallback(async () => {
    try {
      const cameraPermission = await navigator.permissions.query({ name: 'camera' as PermissionName });
      const micPermission = await navigator.permissions.query({ name: 'microphone' as PermissionName });

      setState((prev) => ({
        ...prev,
        permissions: {
          camera: cameraPermission.state as any,
          microphone: micPermission.state as any,
        },
      }));
    } catch (error) {
      console.warn('Permissions API not supported, will request on stream creation');
    }
  }, []);

  // Request media stream with selected devices
  const requestMediaStream = useCallback(
    async (videoEnabled: boolean = true, audioEnabled: boolean = true) => {
      try {
        // Stop existing stream if any
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((track) => track.stop());
        }

        // Video constraints following WebRTC best practices
        // Use 'ideal' to request 720p but allow camera to choose closest supported resolution
        // This approach is more flexible than Discord (which forces 16:9 and causes cropping issues)
        const constraints: MediaStreamConstraints = {
          video: videoEnabled
            ? {
                deviceId: state.selectedCamera ? { exact: state.selectedCamera } : undefined,
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30 },
              }
            : false,
          audio: audioEnabled
            ? {
                deviceId: state.selectedMicrophone ? { exact: state.selectedMicrophone } : undefined,
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              }
            : false,
        };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        streamRef.current = stream;

        // After getting stream, enumerate devices again to get labels
        await enumerateDevices();
        await checkPermissions();

        setState((prev) => ({
          ...prev,
          stream,
          cameraEnabled: videoEnabled,
          microphoneEnabled: audioEnabled,
          error: null,
          permissions: {
            camera: videoEnabled ? 'granted' : prev.permissions.camera,
            microphone: audioEnabled ? 'granted' : prev.permissions.microphone,
          },
        }));

        return stream;
      } catch (error: any) {
        console.error('Error requesting media stream:', error);

        let errorMessage = 'Failed to access camera/microphone';
        if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
          errorMessage = 'Permission denied. Please allow camera and microphone access.';
          setState((prev) => ({
            ...prev,
            permissions: {
              camera: videoEnabled ? 'denied' : prev.permissions.camera,
              microphone: audioEnabled ? 'denied' : prev.permissions.microphone,
            },
          }));
        } else if (error.name === 'NotFoundError') {
          errorMessage = 'No camera or microphone found.';
        }

        setState((prev) => ({
          ...prev,
          error: errorMessage,
          stream: null,
        }));

        return null;
      }
    },
    [state.selectedCamera, state.selectedMicrophone, enumerateDevices, checkPermissions]
  );

  // Select camera
  const selectCamera = useCallback(
    (deviceId: string) => {
      setState((prev) => ({ ...prev, selectedCamera: deviceId }));
      savePreference(STORAGE_KEYS.CAMERA, deviceId);
    },
    [savePreference]
  );

  // Select microphone
  const selectMicrophone = useCallback(
    (deviceId: string) => {
      setState((prev) => ({ ...prev, selectedMicrophone: deviceId }));
      savePreference(STORAGE_KEYS.MICROPHONE, deviceId);
    },
    [savePreference]
  );

  // Select speaker
  const selectSpeaker = useCallback(
    (deviceId: string) => {
      setState((prev) => ({ ...prev, selectedSpeaker: deviceId }));
      savePreference(STORAGE_KEYS.SPEAKER, deviceId);
    },
    [savePreference]
  );

  // Toggle camera
  const toggleCamera = useCallback(async () => {
    const newState = !state.cameraEnabled;
    console.log('Toggle camera:', { current: state.cameraEnabled, new: newState });

    if (newState) {
      // Turning camera ON - need to get video track
      if (streamRef.current) {
        const videoTracks = streamRef.current.getVideoTracks();
        console.log('Video tracks:', videoTracks.length, videoTracks[0]?.readyState, videoTracks[0]?.enabled);

        if (videoTracks.length > 0 && videoTracks[0].readyState === 'live') {
          // Track exists and is live, just enable it
          console.log('Enabling existing track');
          videoTracks[0].enabled = true;
          setState((prev) => ({ ...prev, cameraEnabled: true }));
        } else {
          // Track doesn't exist or is ended, request new stream
          console.log('Track ended or missing, requesting new stream');
          await requestMediaStream(true, state.microphoneEnabled);
        }
      } else {
        // No stream at all, request new stream
        console.log('No stream, requesting new stream');
        await requestMediaStream(true, state.microphoneEnabled);
      }
    } else {
      // Turning camera OFF - just disable the track
      console.log('Disabling camera track');
      if (streamRef.current) {
        const videoTrack = streamRef.current.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.enabled = false;
          console.log('Track disabled:', videoTrack.enabled);
        }
      }
      setState((prev) => ({ ...prev, cameraEnabled: false }));
    }
  }, [state.cameraEnabled, state.microphoneEnabled, requestMediaStream]);

  // Toggle microphone
  const toggleMicrophone = useCallback(() => {
    const newState = !state.microphoneEnabled;
    setState((prev) => ({ ...prev, microphoneEnabled: newState }));

    if (streamRef.current) {
      const audioTrack = streamRef.current.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = newState;
      }
    }
  }, [state.microphoneEnabled]);

  // Cleanup stream on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  // Initialize on mount
  useEffect(() => {
    enumerateDevices();
    checkPermissions();

    // Listen for device changes
    const handleDeviceChange = () => {
      enumerateDevices();
    };

    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);

    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [enumerateDevices, checkPermissions]);

  return {
    ...state,
    requestMediaStream,
    selectCamera,
    selectMicrophone,
    selectSpeaker,
    toggleCamera,
    toggleMicrophone,
    refreshDevices: enumerateDevices,
  };
}
