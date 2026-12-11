'use client';

import { useCallback, useEffect, useState } from 'react';
import { useStudioActions, useStudioState } from '@/contexts/studioStores';
import { useSocket } from '@/contexts/SocketContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useWatchPhoneCameras } from '@/lib/phoneCamera/usePhoneCameras';
import { PhoneCameraDialog } from './PhoneCameraDialog';

/** The camera menu's and More menu's "Use your phone as a camera" open the dialog with this event. */
export const PHONE_CAMERA_EVENT = 'cue:phone-camera';
export const openPhoneCamera = (): void => { window.dispatchEvent(new Event(PHONE_CAMERA_EVENT)); };

/**
 * Phone cameras over every studio view (host, producer, guest), beside the
 * breakout layer: watches the room for phones (lib/phoneCamera/usePhoneCameras)
 * so Program and the stream preview can draw them, and holds the dialog.
 */
export function PhoneCameraLayer({ sessionId, role }: { sessionId: string; role: 'host' | 'producer' | 'guest' }) {
  const { getRoom } = useStudioActions();
  const { connectionState } = useStudioState();
  const { socket } = useSocket();
  const { user } = useUserProfile();
  const [open, setOpen] = useState(false);
  useWatchPhoneCameras(connectionState === 'connected' ? getRoom() : null);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(PHONE_CAMERA_EVENT, show);
    return () => window.removeEventListener(PHONE_CAMERA_EVENT, show);
  }, []);

  const onStage = useCallback((userId: string, on: boolean) => { socket?.emit('stage:phone', { sessionId, userId, on }); }, [socket, sessionId]);
  if (!user?.id) return null;
  return <PhoneCameraDialog open={open} onClose={() => setOpen(false)} sessionId={sessionId} me={user.id} crew={role !== 'guest'} onStage={onStage} />;
}
