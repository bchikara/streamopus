'use client';

import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Socket } from 'socket.io-client';

import { logger } from '@/lib/logger';
import type { LiveKitManager } from '@/lib/streaming/LiveKitManager';
import { deviceFailureOf } from '@/lib/streaming/joinErrors';

/**
 * Turning your own camera and mic on and off, and getting them back when they
 * stop mid-call (permission revoked, device unplugged, another app took it).
 *
 * Turning a device on can fail; the flag only stays on when it really worked,
 * so the toolbar never shows a camera that is not there. A stopped or blocked
 * device raises a notice with a one-click retry (components/studio/DeviceNotice.tsx).
 */

export type LocalDevice = 'camera' | 'microphone';
/** lost: stopped mid-call; blocked: permission refused; busy: could not start (in use by another app, or failed). */
export interface DeviceNotice { device: LocalDevice; reason: 'lost' | 'blocked' | 'busy' }

interface Options {
  managerRef: RefObject<LiveKitManager | null>;
  sessionIdRef: RefObject<string | null>;
  socket: Socket | null;
  isCameraOn: boolean;
  isMicOn: boolean;
  setIsCameraOn: Dispatch<SetStateAction<boolean>>;
  setIsMicOn: Dispatch<SetStateAction<boolean>>;
}

interface DeviceSwitcher {
  toggleCamera: (on: boolean) => Promise<void>;
  toggleMicrophone: (on: boolean) => Promise<void>;
}

/**
 * Turns a device on or off. The flag goes up at once (the button responds
 * immediately) and comes back down if turning it on fails, with a "blocked"
 * notice, so the toolbar never claims a camera or mic that is not there.
 */
export async function switchDevice(
  manager: DeviceSwitcher,
  device: LocalDevice,
  on: boolean,
  announce: (device: LocalDevice, on: boolean) => void,
  setNotice: (update: (n: DeviceNotice | null) => DeviceNotice | null) => void,
): Promise<boolean> {
  announce(device, on);
  try {
    await (device === 'camera' ? manager.toggleCamera(on) : manager.toggleMicrophone(on));
    if (on) setNotice((n) => (n?.device === device ? null : n));
    return true;
  } catch (err) {
    logger.error(`[LocalDevices] turning the ${device} ${on ? 'on' : 'off'} failed`, err as Error);
    if (on) {
      announce(device, false);
      setNotice(() => ({ device, reason: err instanceof Error ? deviceFailureOf(err) : 'blocked' }));
    }
    return false;
  }
}

export function useLocalDevices(o: Options) {
  const { managerRef, sessionIdRef, socket, isCameraOn, isMicOn, setIsCameraOn, setIsMicOn } = o;
  const [deviceNotice, setDeviceNotice] = useState<DeviceNotice | null>(null);
  /**
   * What the person wants on, as opposed to what is published right now: a dropped
   * connection unpublishes everything, and a rejoin must bring back what they had.
   * Changed only by their own toggles, a host mute, a device stopping, or a join.
   */
  const wanted = useRef<Record<LocalDevice, boolean>>({ camera: true, microphone: true });

  const announce = useCallback((device: LocalDevice, on: boolean) => {
    if (device === 'camera') {
      setIsCameraOn(on);
      socket?.emit('camera-state-changed', { sessionId: sessionIdRef.current, isCameraOn: on });
    } else {
      setIsMicOn(on);
      socket?.emit('mic-state-changed', { sessionId: sessionIdRef.current, isMicOn: on });
    }
  }, [socket, sessionIdRef, setIsCameraOn, setIsMicOn]);

  const setDevice = useCallback(async (device: LocalDevice, on: boolean) => {
    const manager = managerRef.current;
    if (!manager) return;
    wanted.current[device] = on;
    if (!(await switchDevice(manager, device, on, announce, setDeviceNotice)) && on) wanted.current[device] = false;
  }, [managerRef, announce]);

  const toggleCamera = useCallback(() => { void setDevice('camera', !isCameraOn); }, [setDevice, isCameraOn]);
  const toggleMic = useCallback(() => { void setDevice('microphone', !isMicOn); }, [setDevice, isMicOn]);

  /** A device stopped on its own (LiveKitManager onLocalTrackEnded). Stable, so a join-time callback can keep it. */
  const lostRef = useRef<(device: LocalDevice) => void>(() => {});
  lostRef.current = (device: LocalDevice) => {
    wanted.current[device] = false;
    announce(device, false);
    setDeviceNotice({ device, reason: 'lost' });
  };
  const onDeviceLost = useCallback((device: LocalDevice) => lostRef.current(device), []);

  /** A device did not start at join (LiveKitManager onDeviceFailed): off, with a notice and Try again; the call carries on. */
  const failedRef = useRef<(device: LocalDevice, err: Error) => void>(() => {});
  failedRef.current = (device: LocalDevice, err: Error) => {
    logger.warn(`[LocalDevices] the ${device} did not start at join`, { name: err.name, error: err.message });
    wanted.current[device] = false;
    announce(device, false);
    setDeviceNotice({ device, reason: deviceFailureOf(err) });
  };
  const onDeviceFailed = useCallback((device: LocalDevice, err: Error) => failedRef.current(device, err), []);

  return {
    toggleCamera,
    toggleMic,
    onDeviceLost,
    onDeviceFailed,
    deviceNotice,
    /** Read what the person wants on (for a rejoin), or set it (at join). */
    wantedDevices: wanted,
    /**
     * A join starts: remember what the person wants on, and show exactly that until the join publishes
     * (the manager's onLocalStreamsReady then sets the real state). A guest who joined without a camera
     * or mic reads off even when the video server is never reached; a camera that is wanted reads on so
     * its tile can say why there is no picture yet (components/studio/VideoServerStatus.tsx).
     */
    beginJoin: useCallback((want: Record<LocalDevice, boolean>) => {
      wanted.current = { ...want };
      setIsCameraOn(want.camera);
      setIsMicOn(want.microphone);
    }, [setIsCameraOn, setIsMicOn]),
    retryDevice: useCallback((device: LocalDevice) => { void setDevice(device, true); }, [setDevice]),
    dismissDeviceNotice: useCallback(() => setDeviceNotice(null), []),
  };
}
