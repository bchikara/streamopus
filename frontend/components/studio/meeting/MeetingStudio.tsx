'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useHostSession } from '@/hooks/useHostSession';
import { useScreenShare } from '@/hooks/useScreenShare';
import { resolveUserId, resolveUserName } from '@/lib/auth/user';
import { shouldTranscribe } from '@/lib/meeting/capture';
import MediaAudioReceiver from '@/components/studio/MediaAudioReceiver';
import ParticipantAudioControl from '@/components/studio/ParticipantAudioControl';
import ReconnectingOverlay from '@/components/studio/ReconnectingOverlay';
import { HostPresence } from '@/components/studio/HostPresence';
import { DeviceNotice } from '@/components/studio/DeviceNotice';
import { StudioLoading } from '@/components/studio/StudioLoading';
import { ParticipantGrid } from '@/components/studio/ParticipantGrid';
import { useChatUnread, useReactions, useSpeakers } from '@/components/studio/guest/useGuestRoom';
import { useMeeting } from './useMeeting';
import { useMeetingCapture } from './useMeetingCapture';
import { JoinNotice, PauseTranscript, TranscribingChip } from './MeetingNotice';
import { MeetingDock, type MeetingPanel } from './MeetingDock';
// Each side panel in its own error boundary (components/studio/PanelBoundary.tsx).
import RawChatSidebar from '@/components/studio/ChatSidebar';
import { ParticipantsSidebar as RawParticipants } from '@/components/studio/ParticipantsSidebar';
import { withPanelBoundary } from '@/components/studio/PanelBoundary';
import { TranscriptPanel as RawTranscript } from './TranscriptPanel';
import { AssistantPanel as RawAssistant } from './AssistantPanel';
import { useAssistant } from './useAssistant';

const ChatSidebar = withPanelBoundary(RawChatSidebar, 'chat');
const ParticipantsSidebar = withPanelBoundary(RawParticipants, 'people');
const TranscriptPanel = withPanelBoundary(RawTranscript, 'transcript');
const AssistantPanel = withPanelBoundary(RawAssistant, 'assistant');

/**
 * A meeting (session kind 'meeting', tracker mtg-conversation-mode): the
 * studio's people tiles and chat with a live transcript, modelled on Google
 * Meet's transcript and Claude Meetings. Built apart from HostView and
 * GuestStudio so no Record button, local recorder, egress or scene is ever
 * mounted; the server refuses all of them for a meeting as well.
 */

type Session = ReturnType<typeof useHostSession>;
export type MeetingSeat = 'host' | 'producer' | 'guest';

const END_WAIT_MS = 5000;

export function MeetingStudio({ sessionId, role, title }: { sessionId: string; role: MeetingSeat; title: string }) {
  const session = useHostSession(sessionId, role);
  if (session.error) return <StudioLoading label="Could not join the meeting" detail={session.error} />;
  if (!session.isJoined) return <StudioLoading label="Joining the meeting" detail="Setting up your camera and mic" />;
  return <MeetingRoom sessionId={sessionId} role={role} title={title} session={session} />;
}

function RoomAudio({ session: s }: { session: Session }) {
  const people = Array.from(s.participants.values());
  return (
    <>
      <MediaAudioReceiver />
      {people.map((p) => <ParticipantAudioControl key={`audio-camera-${p.userId}`} sourceId={`${p.userId}-camera`} stream={p.stream} isMicOn={p.isMicOn} />)}
      {people.filter((p) => p.isScreenSharing && p.screenStream).map((p) => <ParticipantAudioControl key={`audio-screen-${p.userId}`} sourceId={`${p.userId}-screen`} stream={p.screenStream} />)}
    </>
  );
}

function SidePanels({ sessionId, role, session: s, panel, onClose, myId }: { sessionId: string; role: MeetingSeat; session: Session; panel: MeetingPanel | null; onClose: () => void; myId: string }) {
  return (
    <>
      <ParticipantsSidebar isOpen={panel === 'people'} onClose={onClose} isHost={role === 'host'} role={role}
        user={s.user ? { name: s.user.name, email: s.user.provider === 'guest' ? undefined : s.user.email } : null}
        participants={s.participants} isMicOn={s.isMicOn} isCameraOn={s.isCameraOn} onInvite={() => undefined} />
      <ChatSidebar isOpen={panel === 'chat'} onClose={onClose} sessionId={sessionId} currentUserId={myId} currentUserName={resolveUserName(s.user, 'Guest')} socket={s.socket} />
    </>
  );
}

/** The host ends: the server saves the transcript, then the host lands on its page in the Library. */
function useEndMeeting(sessionId: string, s: Session, meetingId: string, endedId: string | null) {
  const router = useRouter();
  const [ending, setEnding] = useState(false);
  useEffect(() => {
    if (!ending) return;
    const go = (id: string) => { s.leaveSession(); router.push(id ? `/dashboard/library/meeting/${id}` : '/dashboard/library?tab=meetings'); };
    if (endedId) { go(endedId); return; }
    const t = window.setTimeout(() => go(meetingId), END_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [ending, endedId, meetingId, router, s]);
  return () => { setEnding(true); s.socket?.emit('end-session', sessionId); };
}

function MeetingRoom({ sessionId, role, title, session: s }: { sessionId: string; role: MeetingSeat; title: string; session: Session }) {
  const myId = resolveUserId(s.user) || '';
  const meeting = useMeeting(sessionId, s.socket);
  const optedOut = meeting.optedOut.includes(myId);
  // The workspace's meeting rules may not transcribe this person or this meeting at all: the mic is then never sent.
  const allowed = meeting.policy ? meeting.policy.you.transcribed : true;
  const active = shouldTranscribe({ joined: meeting.loaded && meeting.policy !== null, ended: meeting.endedId !== null, paused: meeting.paused, optedOut: optedOut || !allowed, micOn: s.isMicOn, hasMic: Boolean(s.localMicStream ?? s.localStream) });
  const trouble = useMeetingCapture(sessionId, s.localMicStream ?? s.localStream, active);
  const [panel, setPanel] = useState<MeetingPanel | null>('transcript');
  const unread = useChatUnread(s.socket, panel === 'chat', myId);
  const reactions = useReactions(s.socket);
  const speakers = useSpeakers(s.localStream);
  const share = useScreenShare({ socket: s.socket, contextStartScreenShare: s.contextStartScreenShare, contextStopScreenShare: s.contextStopScreenShare, showToast: s.showToast });
  const end = useEndMeeting(sessionId, s, meeting.id, meeting.endedId);
  const runs = role === 'host' || role === 'producer';
  const assistant = useAssistant(sessionId, s.socket, { on: s.isMicOn, toggle: s.toggleMic, deviceId: (s.localMicStream ?? s.localStream)?.getAudioTracks()[0]?.getSettings().deviceId });
  const people = useMemo(() => [
    { userId: myId, name: resolveUserName(s.user, 'You'), optedOut },
    ...Array.from(s.participants.values()).map((p) => ({ userId: p.userId, name: p.userName, optedOut: meeting.optedOut.includes(p.userId) })),
  ], [myId, s.user, s.participants, optedOut, meeting.optedOut]);
  const toggleOptOut = (v: boolean) => { void meeting.setOptOut(v).then((ok) => { if (!ok) s.showToast('error', 'Could not save that. Try again.'); }); };
  const unremembered = meeting.unremembered.includes(myId);
  const toggleRemember = (remember: boolean) => { void meeting.setRemembered(remember).then((ok) => { if (!ok) s.showToast('error', 'Could not save that. Try again.'); }); };
  const close = () => setPanel(null);

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-white font-tape text-black">
      <RoomAudio session={s} />
      <header className="relative z-20 flex flex-wrap items-center gap-3 px-3 pb-2 pt-3 sm:px-5">
        <h1 className="min-w-0 truncate font-tape-display text-[20px] font-medium">{title || 'Meeting'}</h1>
        <TranscribingChip paused={meeting.paused} optedOut={optedOut} policy={meeting.policy} assistantOn={assistant.loaded && assistant.settings.enabled} />
        {runs && (meeting.policy?.transcribe ?? true) && <PauseTranscript paused={meeting.paused} onToggle={() => void meeting.setPaused(!meeting.paused)} />}
      </header>
      <div className="relative z-10 flex min-h-0 flex-1 gap-3 px-2 sm:px-5">
        <section aria-label="People" className="relative flex min-h-0 min-w-0 flex-1 pb-2">
          <JoinNotice meetingId={meeting.id} optedOut={optedOut} onOptOut={toggleOptOut} policy={meeting.policy} unremembered={unremembered} onRemember={toggleRemember} />
          <ParticipantGrid
            participants={s.participants} localStream={s.localStream} localScreenStream={s.localScreenStream} user={{ name: resolveUserName(s.user, 'You') }}
            isHost={role === 'host'} isScreenSharing={s.contextIsScreenSharing} isCameraOn={s.isCameraOn} isMicOn={s.isMicOn} hasRaisedHand={s.hasRaisedHand}
            showInviteCard={false} onHideInviteCard={() => undefined} sessionId={sessionId}
            participantReactions={reactions.reactions} onReactionComplete={reactions.remove}
            renderTileActions={(userId) => meeting.optedOut.includes(userId)
              ? <span className="absolute bottom-2 right-2 rounded-full bg-black/75 px-2.5 py-1 text-[12px] font-medium text-white sm:bottom-3 sm:right-3">Not transcribed</span>
              : null}
          />
        </section>
        <TranscriptPanel isOpen={panel === 'transcript'} onClose={close} lines={meeting.lines} paused={meeting.paused} people={people} trouble={trouble} failed={meeting.failed} />
        <AssistantPanel isOpen={panel === 'assistant'} onClose={close} runs={runs} assistant={assistant} meetingId={meeting.id} sessionId={sessionId} />
        <SidePanels sessionId={sessionId} role={role} session={s} panel={panel} onClose={close} myId={myId} />
      </div>
      <MeetingDock
        isHost={role === 'host'}
        mic={{ on: s.isMicOn, stream: s.localMicStream ?? null, toggle: s.toggleMic }}
        camera={{ on: s.isCameraOn, toggle: s.toggleCamera }}
        share={{ on: s.contextIsScreenSharing, start: () => void share.startScreenShare(), stop: share.stopScreenShare }}
        hand={{ up: s.hasRaisedHand, toggle: s.toggleRaiseHand }}
        speakers={speakers} transcribed={{ on: !optedOut && allowed, toggle: () => { if (allowed) toggleOptOut(!optedOut); } }}
        connection={{ quality: s.connectionQuality, state: s.connectionState, rtt: s.connectionMetrics?.rtt, loss: s.connectionMetrics?.packetLoss }}
        panel={panel} onPanel={(p) => setPanel((cur) => (cur === p ? null : p))} peopleCount={s.participants.size + 1} unread={unread}
        onLeave={s.leaveSession} onEnd={end}
      />
      <RoomOverlays sessionId={sessionId} role={role} session={s} />
    </div>
  );
}

function RoomOverlays({ sessionId, role, session: s }: { sessionId: string; role: MeetingSeat; session: Session }) {
  return (
    <>
      <DeviceNotice />
      {/* Guests see the host's end or absence the way the studio shows it. */}
      {role !== 'host' && <HostPresence socket={s.socket} sessionId={sessionId} onLeave={s.leaveSession} isMicOn={s.isMicOn} isCameraOn={s.isCameraOn} toggleMic={s.toggleMic} toggleCamera={s.toggleCamera} notify={(m) => s.showToast('info', m, 5000)} />}
      <ReconnectingOverlay isVisible={s.isReconnecting} attempt={s.reconnectAttempt} maxAttempts={s.maxRetries} onCancel={s.leaveSession} />
    </>
  );
}
