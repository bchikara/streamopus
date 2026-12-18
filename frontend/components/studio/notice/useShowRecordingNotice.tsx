'use client';

import type { Socket } from 'socket.io-client';
import { useLiveOn } from '@/components/studio/liveTranscript/useLiveTranscript';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';
import { captureOf, type NoticePlace, type NoticeRole } from '@/lib/studio/recordingNotice';
import { RecordingNotice, useRecordingNotice, type RecordingNoticeState } from './RecordingNotice';

/**
 * A show's recording notice (RecordingNotice.tsx): the take's state from the
 * server's socket events (useHostSession / useGuestRecordingTrigger set
 * `recording` from recording-started, recording-state-sync on (re)join, and
 * recording-stopped) and whether the live transcript runs with it.
 */
export function useShowRecordingNotice(socket: Socket | null, sessionId: string, recording: boolean): RecordingNoticeState {
  const transcript = useLiveOn(socket, sessionId);
  return useRecordingNotice(captureOf(recording, transcript));
}

interface StageProps { socket: Socket | null; sessionId: string; recording: boolean; role: Exclude<NoticeRole, 'audience'>; place: NoticePlace }

/** The notice over the studio stage, for the host, a producer or a guest. */
export function StageRecordingNotice({ socket, sessionId, recording, role, place }: StageProps) {
  const notice = useShowRecordingNotice(socket, sessionId, recording);
  const audioOnly = useAudioOnly();
  return <RecordingNotice notice={notice} who={{ role, place, kind: 'show', audioOnly }} />;
}
