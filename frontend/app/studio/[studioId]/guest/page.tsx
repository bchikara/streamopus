'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useStudio } from '@/contexts/StudioContext';
import VideoGrid from '@/components/studio/VideoGrid';
import ControlBar from '@/components/studio/ControlBar';

export default function GuestStudioPage() {
  const params = useParams();
  const router = useRouter();
  const studioId = params.studioId as string;
  const {
    participants,
    localStream,
    isCameraOn,
    isMicOn,
    joinStudio,
    leaveStudio,
    toggleCamera,
    toggleMic,
  } = useStudio();

  const [isJoined, setIsJoined] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guestName, setGuestName] = useState('');
  const [showJoinScreen, setShowJoinScreen] = useState(true);

  const handleJoin = async () => {
    if (!guestName.trim()) {
      setError('Please enter your name');
      return;
    }

    try {
      await joinStudio(studioId, `guest-${Date.now()}`, guestName, 'guest');
      setIsJoined(true);
      setShowJoinScreen(false);
    } catch (err: any) {
      console.error('Failed to join studio:', err);
      setError(err.message || 'Failed to join studio');
    }
  };

  useEffect(() => {
    return () => {
      if (isJoined) {
        leaveStudio();
      }
    };
  }, [isJoined, leaveStudio]);

  if (showJoinScreen) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-black">
        <div className="bg-gray-900 p-8 rounded-lg shadow-xl max-w-md w-full">
          <h1 className="text-white text-2xl font-bold mb-6 text-center">Join Studio</h1>

          <div className="mb-6">
            <label className="block text-gray-300 mb-2">Your Name</label>
            <input
              type="text"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              onKeyPress={(e) => e.key === 'Enter' && handleJoin()}
              placeholder="Enter your name"
              className="w-full px-4 py-3 bg-gray-800 text-white rounded-lg border border-gray-700 focus:border-blue-500 focus:outline-none"
            />
          </div>

          {error && <div className="mb-4 text-red-500 text-sm">{error}</div>}

          <button
            onClick={handleJoin}
            disabled={!guestName.trim()}
            className="w-full px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-700 disabled:cursor-not-allowed font-semibold"
          >
            Join Studio
          </button>

          <div className="mt-6 text-center text-gray-400 text-sm">
            <p>Make sure to allow camera and microphone access</p>
          </div>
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
          localUserName={guestName}
          isLocalCameraOn={isCameraOn}
          isLocalMicOn={isMicOn}
          isHost={false}
        />
      </div>

      {/* Control Bar */}
      <div className="px-6 py-4 bg-gray-900 border-t border-gray-800">
        <ControlBar
          isMicOn={isMicOn}
          isCameraOn={isCameraOn}
          isHost={false}
          onToggleMic={toggleMic}
          onToggleCamera={toggleCamera}
          onLeave={handleLeave}
        />
      </div>
    </div>
  );
}
