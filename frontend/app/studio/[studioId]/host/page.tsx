'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useStudio } from '@/contexts/StudioContext';
import { useAuth } from '@/contexts/auth/AuthContext';
import VideoGrid from '@/components/studio/VideoGrid';
import ControlBar from '@/components/studio/ControlBar';

export default function HostStudioPage() {
  const params = useParams();
  const router = useRouter();
  const studioId = params.studioId as string;
  const { user } = useAuth();
  const {
    participants,
    localStream,
    isRecording,
    isCameraOn,
    isMicOn,
    joinStudio,
    leaveStudio,
    toggleCamera,
    toggleMic,
    startRecording,
    stopRecording,
  } = useStudio();

  const [isJoined, setIsJoined] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Join studio on mount
  useEffect(() => {
    if (!user) {
      setError('Please log in to join the studio');
      return;
    }

    const join = async () => {
      try {
        await joinStudio(
          studioId,
          user.id || user._id || 'test-user',
          user.name || user.username || 'Host',
          'host'
        );
        setIsJoined(true);
      } catch (err: any) {
        console.error('Failed to join studio:', err);
        setError(err.message || 'Failed to join studio');
      }
    };

    join();

    return () => {
      leaveStudio();
    };
  }, [studioId, user, joinStudio, leaveStudio]);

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
        </div>
      </div>
    );
  }

  const handleLeave = () => {
    leaveStudio();
    router.push('/');
  };

  return (
    <div className="flex flex-col h-screen bg-black">
      {/* Top Bar */}
      <div className="flex items-center justify-between px-6 py-4 bg-gray-900 border-b border-gray-800">
        <div className="flex items-center space-x-4">
          <h1 className="text-white text-xl font-semibold">Studio Session</h1>
          <span className="px-3 py-1 bg-red-600 text-white text-sm rounded-full">
            {isRecording ? '🔴 REC' : 'LIVE'}
          </span>
        </div>

        <div className="flex items-center space-x-4">
          <div className="text-gray-400 text-sm">
            {participants.size + 1} participant{participants.size + 1 !== 1 ? 's' : ''}
          </div>
        </div>
      </div>

      {/* Main Content - Video Grid */}
      <div className="flex-1 p-6 overflow-auto">
        <VideoGrid
          localStream={localStream}
          participants={participants}
          localUserName={user?.name || user?.username || 'Host'}
          isLocalCameraOn={isCameraOn}
          isLocalMicOn={isMicOn}
          isHost={true}
          maxSlots={4}
        />
      </div>

      {/* Control Bar */}
      <div className="px-6 py-4 bg-gray-900 border-t border-gray-800">
        <ControlBar
          isMicOn={isMicOn}
          isCameraOn={isCameraOn}
          isRecording={isRecording}
          isHost={true}
          onToggleMic={toggleMic}
          onToggleCamera={toggleCamera}
          onStartRecording={startRecording}
          onStopRecording={stopRecording}
          onLeave={handleLeave}
        />
      </div>
    </div>
  );
}
