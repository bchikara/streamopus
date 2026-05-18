'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useHostSession } from '@/hooks/useHostSession';
import { useScriptTeleprompter } from '@/hooks/useScriptTeleprompter';
import { useScreenShare } from '@/hooks/useScreenShare';
import { useRecording } from '@/contexts/RecordingContext';
import InvitePeopleModal from '@/components/studio/modals/InvitePeopleModal';
import CleanStudioSettingsPanel from '@/components/studio/modals/CleanStudioSettingsPanel';
import AllSettingsModal from '@/components/studio/modals/AllSettingsModal';
import LiveStreamPanel from '@/components/studio/modals/LiveStreamPanel';
import { BrandSidebar, TextSidebar, MediaSidebar } from '@/components/studio/sidebars';
import EndSessionModal from '@/components/studio/modals/EndSessionModal';
import MediaAudioReceiver from '@/components/studio/MediaAudioReceiver';
import Teleprompter from '@/components/studio/Teleprompter';
import ChatSidebar from '@/components/studio/ChatSidebar';
import ParticipantAudioControl from '@/components/studio/ParticipantAudioControl';
import ReconnectingOverlay from '@/components/studio/ReconnectingOverlay';
import { RecordingSettingsModal } from '@/components/studio/modals/RecordingSettingsModal';
import { RecordingAnalyticsModal } from '@/components/studio/modals/RecordingAnalyticsModal';
import { ErrorRecoveryModal } from '@/components/studio/modals/ErrorRecoveryModal';
import { ParticipantsSidebar } from '@/components/studio/ParticipantsSidebar';
import { StudioControlBar } from '@/components/studio/StudioControlBar';
import { StudioNavbar } from '@/components/studio/StudioNavbar';
import { ScriptEditorPanel } from '@/components/studio/ScriptEditorPanel';
import { SidebarIconRail } from '@/components/studio/SidebarIconRail';
import { ParticipantGrid } from '@/components/studio/ParticipantGrid';
import '../../../app/studio/script-editor.css';

interface HostViewProps {
  sessionId: string;
  role?: 'host' | 'guest' | 'producer';
}

export default function HostView({ sessionId, role = 'host' }: HostViewProps) {
  const isHost = role === 'host';
  const router = useRouter();

  const session = useHostSession(sessionId, role);
  const {
    user, userLoading, isJoined, error, joinRequests,
    isRecording, recordingDuration, isRecordingTransitioning, recordingState,
    recordingSettings, updateRecordingSettings, completedRecordingData,
    handleStartRecording, handleStopRecording,
    handleApproveJoinRequest, handleRejectJoinRequest, handleEndSession,
    participants, localStream, isCameraOn, isMicOn, hasRaisedHand,
    contextIsScreenSharing, toggleCamera, toggleMic, toggleRaiseHand, sendReaction,
    contextStartScreenShare, contextStopScreenShare,
    isReconnecting, reconnectAttempt, maxRetries,
    connectionState, connectionQuality, connectionMetrics,
    socket, showToast, leaveSession,
    showRecordingSettings, setShowRecordingSettings,
    showRecordingAnalytics, setShowRecordingAnalytics,
    showErrorRecovery, setShowErrorRecovery,
    currentError, setCurrentError, errorRetryAction, setErrorRetryAction,
  } = session;

  const { addSourceToRecording } = useRecording();

  const script = useScriptTeleprompter(sessionId);
  const {
    showScriptMenu, setShowScriptMenu,
    showScriptEditor, setShowScriptEditor,
    showTeleprompter, setShowTeleprompter,
    scriptContent, currentFontSize,
    scriptEditorRef,
    handleScriptChange, handleOpenTeleprompter, handleCloseTeleprompter,
    applyFormat, increaseFontSize, decreaseFontSize,
  } = script;

  const screenShare = useScreenShare(
    sessionId,
    contextStartScreenShare,
    contextStopScreenShare,
    socket,
    recordingState,
    addSourceToRecording,
    user,
    (message: string, type: string, duration?: number) => showToast(type as any, message, duration),
  );
  const { localScreenStream, showShareMenu, setShowShareMenu, startScreenShare, stopScreenShare } = screenShare;

  const isScreenSharing = contextIsScreenSharing;

  // Modal states
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showInvitePeople, setShowInvitePeople] = useState(false);
  const [showStudioSettings, setShowStudioSettings] = useState(false);
  const [showAllSettings, setShowAllSettings] = useState(false);
  const [showSettingsPanel, setShowSettingsPanel] = useState(false);
  const [showLiveStreamPanel, setShowLiveStreamPanel] = useState(false);
  const [showInviteCard, setShowInviteCard] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<'people'>('people');
  const [showRightSidebar, setShowRightSidebar] = useState(false);
  const [showChatSidebar, setShowChatSidebar] = useState(false);
  const [showEndDropdown, setShowEndDropdown] = useState(false);
  const endDropdownRef = useRef<HTMLDivElement>(null);

  const [selectedInviteRole, setSelectedInviteRole] = useState<'guest' | 'producer' | 'host'>('guest');
  const [copiedInviteLink, setCopiedInviteLink] = useState(false);

  // Element sidebar states
  const [showBrandSidebar, setShowBrandSidebar] = useState(false);
  const [showTextSidebar, setShowTextSidebar] = useState(false);
  const [showMediaSidebar, setShowMediaSidebar] = useState(false);

  // Session state
  const [showEndSessionModal, setShowEndSessionModal] = useState(false);

  // Speaker selection state
  const [showSpeakerMenu, setShowSpeakerMenu] = useState(false);
  const [audioOutputDevices, setAudioOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedSpeaker, setSelectedSpeaker] = useState<string>('default');

  // Reaction picker state
  const [showReactionPicker, setShowReactionPicker] = useState(false);

  // Reaction state - map of participantId -> array of active reactions
  const [participantReactions, setParticipantReactions] = useState<Map<string, Array<{ id: string; emoji: string; timestamp: number }>>>(new Map());

  // Pin state
  const [pinnedParticipantId, setPinnedParticipantId] = useState<string | null>(null);
  const [carouselPage, setCarouselPage] = useState(0);

  // Reset carousel page when pinned participant changes
  useEffect(() => {
    setCarouselPage(0);
  }, [pinnedParticipantId]);

  // Reset invite card when participants join
  useEffect(() => {
    if (participants.size > 0) {
      setShowInviteCard(true);
    }
  }, [participants.size]);

  // Close speaker menu when clicking outside
  useEffect(() => {
    if (!showSpeakerMenu) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest('.speaker-menu-container')) {
        setShowSpeakerMenu(false);
      }
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [showSpeakerMenu]);

  // Close end session dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (endDropdownRef.current && !endDropdownRef.current.contains(event.target as Node)) {
        setShowEndDropdown(false);
      }
    };
    if (showEndDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showEndDropdown]);

  // Enumerate audio output devices
  useEffect(() => {
    const getAudioOutputDevices = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        setAudioOutputDevices(devices.filter(d => d.kind === 'audiooutput'));
      } catch (err) { /* device enumeration not supported */ }
    };
    getAudioOutputDevices();
    navigator.mediaDevices.addEventListener('devicechange', getAudioOutputDevices);
    return () => navigator.mediaDevices.removeEventListener('devicechange', getAudioOutputDevices);
  }, []);

  // Listen for reactions from all participants
  useEffect(() => {
    if (!socket) return;
    const MAX_REACTIONS_PER_PARTICIPANT = 15;
    const handleReaction = (data: { socketId: string; emoji: string }) => {
      const participantId = data.socketId === socket.id ? 'local' : data.socketId;
      const reactionId = `${Date.now()}-${Math.random()}`;
      const newReaction = { id: reactionId, emoji: data.emoji, timestamp: Date.now() };
      setParticipantReactions((prev) => {
        const updated = new Map(prev);
        const existing = updated.get(participantId) || [];
        const limitedReactions = existing.length >= MAX_REACTIONS_PER_PARTICIPANT
          ? existing.slice(-(MAX_REACTIONS_PER_PARTICIPANT - 1))
          : existing;
        updated.set(participantId, [...limitedReactions, newReaction]);
        return updated;
      });
      setTimeout(() => {
        setParticipantReactions((prev) => {
          const updated = new Map(prev);
          const reactions = updated.get(participantId) || [];
          updated.set(participantId, reactions.filter(r => r.id !== reactionId));
          return updated;
        });
      }, 21000);
    };
    socket.on('participant-reaction', handleReaction);
    return () => { socket.off('participant-reaction', handleReaction); };
  }, [socket]);

  const togglePin = (participantId: string) => {
    setPinnedParticipantId((prev) => (prev === participantId ? null : participantId));
    setCarouselPage(0);
  };

  const handleSelectSpeaker = async (deviceId: string) => {
    setSelectedSpeaker(deviceId);
    const videoElements = document.querySelectorAll('video');
    for (const video of videoElements) {
      if (typeof (video as any).setSinkId === 'function') {
        await (video as any).setSinkId(deviceId);
      }
    }
    setShowSpeakerMenu(false);
  };

  const handleLeave = () => {
    if (participants.size > 0) {
      setShowEndSessionModal(true);
    } else {
      leaveSession();
      router.push('/dashboard');
    }
  };

  const showToastCompat = (message: string, type: string, duration?: number) => {
    showToast(type as any, message, duration);
  };

  const handleCopyInviteLink = () => {
    const link = `${window.location.origin}/studio/${sessionId}?role=${selectedInviteRole}`;
    navigator.clipboard.writeText(link);
    setCopiedInviteLink(true);
    setTimeout(() => setCopiedInviteLink(false), 2000);
  };

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-black">
        <div className="text-center">
          <div className="text-red-500 text-xl mb-4">⚠️ {error}</div>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!isJoined) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-black">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-white text-lg">Joining studio...</p>
          {error && (
            <div className="mt-4 p-4 bg-red-500/20 border border-red-500 rounded-lg max-w-md mx-auto">
              <p className="text-red-300 text-sm">{error}</p>
            </div>
          )}
        </div>
      </div>
    );
  }


  return (
    <div className="flex h-screen bg-opus-dark-900 relative overflow-hidden">
      <MediaAudioReceiver />

      {Array.from(participants.values()).map((p: any) => (
        <ParticipantAudioControl
          key={`audio-camera-${p.socketId || p.userId}`}
          sourceId={`${p.socketId || p.userId}-camera`}
          stream={p.stream}
          isMicOn={p.isMicOn}
        />
      ))}
      {Array.from(participants.values())
        .filter((p: any) => p.isScreenSharing && p.screenStream)
        .map((p: any) => (
          <ParticipantAudioControl
            key={`audio-screen-${p.socketId || p.userId}`}
            sourceId={`${p.socketId || p.userId}-screen`}
            stream={p.screenStream}
          />
        ))}

      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-opus-purple-600/20 rounded-full filter blur-3xl"></div>
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-opus-gold-500/10 rounded-full filter blur-3xl"></div>
        <div className="absolute top-1/2 left-1/2 w-96 h-96 bg-opus-purple-600/10 rounded-full filter blur-3xl"></div>
      </div>

      <SidebarIconRail
        isHost={isHost}
        showPeople={showRightSidebar && sidebarTab === 'people'}
        showChat={showChatSidebar}
        showBrand={showBrandSidebar}
        showText={showTextSidebar}
        showMedia={showMediaSidebar}
        joinRequestCount={joinRequests.length}
        onTogglePeople={() => { setShowRightSidebar(true); setSidebarTab('people'); }}
        onToggleChat={() => setShowChatSidebar(!showChatSidebar)}
        onToggleBrand={() => setShowBrandSidebar(true)}
        onToggleText={() => setShowTextSidebar(true)}
        onToggleMedia={() => setShowMediaSidebar(true)}
      />

      {/* Main Content */}
      <div className="flex-1 flex relative z-10">
        <div className="flex-1 flex flex-col min-h-0">
          {isJoined && !session.isReconnecting && (
            <div className="h-12 bg-opus-purple-600 flex items-center justify-center gap-3 relative z-20" style={{ display: 'none' }}>
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
              <span className="text-white font-semibold">Connection lost - Reconnecting...</span>
            </div>
          )}

          <StudioNavbar
            userName={user?.name || 'Host'}
            isHost={isHost}
            onBack={() => router.push('/dashboard')}
            onSettings={() => setShowStudioSettings(true)}
            onInvite={() => setShowInvitePeople(true)}
            onLiveStream={() => setShowLiveStreamPanel(true)}
          />

          {/* Video Area */}
          <div className="flex-1 flex flex-col min-h-0">
            {showScriptEditor && (
              <ScriptEditorPanel
                scriptEditorRef={scriptEditorRef}
                currentFontSize={currentFontSize}
                onScriptChange={handleScriptChange}
                onDecreaseFontSize={decreaseFontSize}
                onIncreaseFontSize={increaseFontSize}
                onApplyFormat={applyFormat}
                onOpenTeleprompter={() => handleOpenTeleprompter(setPinnedParticipantId, setCarouselPage)}
              />
            )}

            <div className="flex-1 relative flex items-center justify-center px-6 py-6 min-h-0">
              <div className={`relative w-full h-full ${showScriptEditor ? 'max-w-[75%]' : 'max-w-[85%]'} max-h-full mx-auto transition-all duration-300`}>
                <ParticipantGrid
                  participants={participants}
                  localStream={localStream}
                  localScreenStream={localScreenStream}
                  user={user}
                  isHost={isHost}
                  isScreenSharing={isScreenSharing}
                  isCameraOn={isCameraOn}
                  isMicOn={isMicOn}
                  hasRaisedHand={hasRaisedHand}
                  showInviteCard={showInviteCard}
                  participantReactions={participantReactions}
                  onReactionComplete={(participantId, reactionId) => {
                    setParticipantReactions((prev) => {
                      const updated = new Map(prev);
                      const existing = updated.get(participantId) || [];
                      updated.set(participantId, existing.filter(r => r.id !== reactionId));
                      return updated;
                    });
                  }}
                  onHideInviteCard={() => setShowInviteCard(false)}
                  sessionId={sessionId}
                  selectedInviteRole={selectedInviteRole}
                  onRoleChange={setSelectedInviteRole}
                  copiedLink={copiedInviteLink}
                  onCopyLink={handleCopyInviteLink}
                />
                {showTeleprompter && (
                  <Teleprompter
                    isOpen={showTeleprompter}
                    onClose={handleCloseTeleprompter}
                    scriptContent={scriptContent}
                  />
                )}
              </div>
            </div>

            <StudioControlBar
              isHost={isHost}
              sessionId={sessionId}
              isRecording={isRecording}
              isRecordingTransitioning={isRecordingTransitioning}
              recordingDuration={recordingDuration}
              onStartRecording={handleStartRecording}
              onStopRecording={handleStopRecording}
              isMicOn={isMicOn}
              isCameraOn={isCameraOn}
              hasRaisedHand={hasRaisedHand}
              onToggleMic={toggleMic}
              onToggleCamera={toggleCamera}
              onToggleRaiseHand={toggleRaiseHand}
              showSpeakerMenu={showSpeakerMenu}
              setShowSpeakerMenu={setShowSpeakerMenu}
              audioOutputDevices={audioOutputDevices}
              selectedSpeaker={selectedSpeaker}
              onSelectSpeaker={handleSelectSpeaker}
              showReactionPicker={showReactionPicker}
              setShowReactionPicker={setShowReactionPicker}
              onSendReaction={sendReaction}
              showScriptMenu={showScriptMenu}
              setShowScriptMenu={setShowScriptMenu}
              showScriptEditor={showScriptEditor}
              setShowScriptEditor={setShowScriptEditor}
              showTeleprompter={showTeleprompter}
              setShowTeleprompter={setShowTeleprompter}
              onOpenTeleprompter={() => handleOpenTeleprompter(setPinnedParticipantId, setCarouselPage)}
              isScreenSharing={isScreenSharing}
              showShareMenu={showShareMenu}
              setShowShareMenu={setShowShareMenu}
              onStartScreenShare={startScreenShare}
              onStopScreenShare={stopScreenShare}
              onShowToast={showToastCompat}
              connectionQuality={connectionQuality}
              connectionState={connectionState}
              connectionMetrics={connectionMetrics}
              socket={socket}
              leaveSession={leaveSession}
            />
          </div>
        </div>
      </div>

      <ParticipantsSidebar
        isOpen={showRightSidebar}
        onClose={() => setShowRightSidebar(false)}
        isHost={isHost}
        role={role}
        user={user}
        participants={participants}
        isMicOn={isMicOn}
        isCameraOn={isCameraOn}
        joinRequests={joinRequests}
        onApproveRequest={handleApproveJoinRequest}
        onRejectRequest={handleRejectJoinRequest}
        onInvite={() => setShowInvitePeople(true)}
      />

      {/* Modals */}
      {showInvitePeople && (
        <InvitePeopleModal isOpen={showInvitePeople} onClose={() => setShowInvitePeople(false)} sessionId={sessionId} />
      )}
      {showStudioSettings && (
        <CleanStudioSettingsPanel
          isOpen={showStudioSettings}
          onClose={() => setShowStudioSettings(false)}
          onOpenAllSettings={() => { setShowStudioSettings(false); setShowAllSettings(true); }}
        />
      )}
      {showAllSettings && (
        <AllSettingsModal isOpen={showAllSettings} onClose={() => setShowAllSettings(false)} />
      )}
      {showLiveStreamPanel && (
        <LiveStreamPanel isOpen={showLiveStreamPanel} onClose={() => setShowLiveStreamPanel(false)} sessionId={sessionId} roomName={sessionId} />
      )}

      <BrandSidebar isOpen={showBrandSidebar} onClose={() => setShowBrandSidebar(false)} onAddElement={() => setShowBrandSidebar(false)} />
      <TextSidebar isOpen={showTextSidebar} onClose={() => setShowTextSidebar(false)} onAddElement={() => setShowTextSidebar(false)} />
      <MediaSidebar isOpen={showMediaSidebar} onClose={() => setShowMediaSidebar(false)} isHost={isHost} />

      <ChatSidebar
        isOpen={showChatSidebar}
        onClose={() => setShowChatSidebar(false)}
        sessionId={sessionId}
        currentUserId={user?.id || (user as any)?._id || ''}
        currentUserName={user?.name || 'User'}
        socket={socket}
      />

      <EndSessionModal
        isOpen={showEndSessionModal}
        onClose={() => setShowEndSessionModal(false)}
        onConfirm={handleEndSession}
        participantCount={participants.size}
      />

      <ReconnectingOverlay
        isVisible={isReconnecting}
        attempt={reconnectAttempt}
        maxAttempts={maxRetries}
        reason="Connection lost. Attempting to reconnect..."
      />

      {showRecordingSettings && (
        <RecordingSettingsModal
          isOpen={showRecordingSettings}
          onClose={() => setShowRecordingSettings(false)}
          currentSettings={recordingSettings}
          onSave={updateRecordingSettings}
        />
      )}

      {showRecordingAnalytics && completedRecordingData && (
        <RecordingAnalyticsModal
          isOpen={showRecordingAnalytics}
          onClose={() => setShowRecordingAnalytics(false)}
          recordingId={completedRecordingData.recordingId}
          participants={participants}
          recordingStartTime={completedRecordingData.startTime}
          recordingEndTime={completedRecordingData.endTime}
        />
      )}

      {showErrorRecovery && currentError && (
        <ErrorRecoveryModal
          isOpen={showErrorRecovery}
          onClose={() => {
            setShowErrorRecovery(false);
            setCurrentError(null);
            setErrorRetryAction(null);
          }}
          error={currentError}
          onRetry={errorRetryAction || undefined}
        />
      )}
    </div>
  );
}
