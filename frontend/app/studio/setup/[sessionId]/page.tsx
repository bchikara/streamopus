'use client';

import React, { use, useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, MessageCircle, HelpCircle } from 'lucide-react';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { useMediaDevices } from '@/hooks/useMediaDevices';
import VideoPreview from '@/components/studio/VideoPreview';
import DeviceSelector from '@/components/studio/DeviceSelector';
import PermissionModal from '@/components/studio/PermissionModal';
import { useQuery } from '@apollo/client/react';
import { GET_SESSION } from '@/lib/graphql/sessions';

interface SetupPageProps {
  params: Promise<{
    sessionId: string;
  }>;
}

const HEADPHONES_STORAGE_KEY = 'opus_using_headphones';

export default function SetupPage({ params }: SetupPageProps) {
  const { sessionId } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const inviteRole = searchParams.get('role') as 'guest' | 'producer' | 'host' | null;
  const { user } = useUserProfile();
  const { settings: mediaSettings, updateSettings: updateMediaSettings } = useMediaSettings();
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [usingHeadphones, setUsingHeadphones] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [userName, setUserName] = useState('');
  const [userRole, setUserRole] = useState<'host' | 'producer' | 'guest'>('guest');
  const [showHelpDropdown, setShowHelpDropdown] = useState(false);

  // Fetch session from backend to determine role
  const { data: sessionData, loading: sessionLoading } = useQuery<{ session: any }>(GET_SESSION, {
    variables: { id: sessionId },
    skip: !sessionId,
  });

  // Media devices hook
  const {
    cameras,
    microphones,
    speakers,
    selectedCamera,
    selectedMicrophone,
    selectedSpeaker,
    cameraEnabled,
    microphoneEnabled,
    stream,
    permissions,
    isLoading,
    error,
    requestMediaStream,
    selectCamera,
    selectMicrophone,
    selectSpeaker,
    toggleCamera,
    toggleMicrophone,
  } = useMediaDevices();

  // Auto-detect role from URL parameter or backend session data and pre-fill user name
  useEffect(() => {
    console.log('Role Detection Debug:', {
      inviteRole,
      hasSessionData: !!sessionData?.session,
      hasUser: !!user,
      sessionData: sessionData?.session,
      user: user,
      userId: user?.id,
      userIdAlt: (user as any)?._id,
      sessionUserId: sessionData?.session?.userId,
    });

    // Priority 1: If there's an invite role in the URL, use it (for invite links)
    if (inviteRole) {
      console.log(`🔗 [Setup] Using role from invite link: ${inviteRole}`);
      setUserRole(inviteRole);
      if (user) {
        setUserName(user.name || (user as any).username || '');
      } else {
        setUserName(''); // Guest without login - they'll enter name manually
      }
      return;
    }

    if (!sessionData?.session) {
      // No session data yet - wait for it
      console.log('No session data - waiting...');
      return;
    }

    if (!user) {
      // Not logged in and no invite role - default to guest
      console.log('No user and no invite role - defaulting to guest');
      setUserRole('guest');
      setUserName('');
      return;
    }

    const session = sessionData.session;
    const defaultName = user.name || (user as any).username || '';

    // Check if user is the creator (host)
    if (session.userId === user.id || session.userId === (user as any)._id) {
      console.log('User is HOST - session creator');
      setUserRole('host');
      setUserName(defaultName);
    }
    // Check if user is invited as producer
    else if (session.invitees?.some((inv: any) => inv.email === user.email && inv.role === 'producer')) {
      console.log('User is PRODUCER - invited');
      setUserRole('producer');
      setUserName(defaultName);
    }
    // Otherwise guest - but still pre-fill their name if logged in
    else {
      console.log('User is GUEST - no matching criteria');
      setUserRole('guest');
      setUserName(defaultName); // Pre-fill name for logged-in guests too!
    }
  }, [sessionData, user, inviteRole]);

  // Load headphones preference
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(HEADPHONES_STORAGE_KEY);
      if (saved !== null) {
        setUsingHeadphones(saved === 'true');
      }
    }
  }, []);

  // Save headphones preference
  const handleHeadphonesToggle = (value: boolean) => {
    setUsingHeadphones(value);
    if (typeof window !== 'undefined') {
      localStorage.setItem(HEADPHONES_STORAGE_KEY, value.toString());
    }
  };

  // Request media stream on mount
  useEffect(() => {
    const initializeMedia = async () => {
      await requestMediaStream(true, true);
    };

    initializeMedia();
  }, [requestMediaStream]);

  // Detect quality from stream
  const getQualityLabel = () => {
    if (!stream) return 'Auto';

    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) return 'Auto';

    const settings = videoTrack.getSettings();
    const width = settings.width || 0;
    const height = settings.height || 0;
    const frameRate = settings.frameRate || 30;

    if (width >= 3840 || height >= 2160) return `4K / ${Math.round(frameRate)}fps`;
    if (width >= 1920 || height >= 1080) return `1080p / ${Math.round(frameRate)}fps`;
    if (width >= 1280 || height >= 720) return `720p / ${Math.round(frameRate)}fps`;
    return `${width}x${height} / ${Math.round(frameRate)}fps`;
  };

  const handleJoinStudio = async () => {
    if (!userName.trim()) {
      alert('Please enter your name');
      return;
    }

    setIsJoining(true);

    // Save media settings to context (persisted to localStorage)
    updateMediaSettings({
      selectedCamera,
      selectedMicrophone,
      selectedSpeaker,
      cameraEnabled,
      microphoneEnabled,
      usingHeadphones,
    });

    // Save userName and role to sessionStorage (only these, not device settings)
    // This is temporary for the session and will be cleared on refresh
    const setupConfig = {
      userName,
      userRole,
    };

    sessionStorage.setItem('studio_setup_config', JSON.stringify(setupConfig));

    console.log('✅ [Setup] Saved settings to context:', {
      userName,
      userRole,
      selectedCamera,
      selectedMicrophone,
      cameraEnabled,
      microphoneEnabled,
    });

    // Navigate to studio with fromSetup flag
    setTimeout(() => {
      router.push(`/studio/${sessionId}?fromSetup=true`);
    }, 500);
  };

  const handleAllowAccess = async () => {
    const result = await requestMediaStream(true, true);
    // Show modal if permissions were denied
    if (permissions.camera === 'denied' || permissions.microphone === 'denied') {
      setShowPermissionModal(true);
    }
  };

  if (isLoading || sessionLoading) {
    return (
      <div className="min-h-screen bg-opus-dark-900 flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-opus-purple-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-gray-400">Setting up your studio...</p>
        </div>
      </div>
    );
  }

  // Show login prompt for non-authenticated users trying to be host
  if (userRole === 'host' && !user) {
    return (
      <div className="min-h-screen bg-opus-dark-900 flex items-center justify-center">
        <div className="text-center">
          <div className="text-yellow-500 text-6xl mb-4">⚠️</div>
          <h1 className="text-red-500 text-2xl mb-4">Please log in to join the studio</h1>
          <button
            onClick={() => router.push('/login')}
            className="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-opus-dark-900 flex flex-col relative overflow-hidden">
      {/* Background Glow Effects */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-opus-purple-600/20 rounded-full filter blur-3xl"></div>
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-opus-gold-500/10 rounded-full filter blur-3xl"></div>
        <div className="absolute top-1/2 left-1/2 w-96 h-96 bg-opus-purple-600/10 rounded-full filter blur-3xl"></div>
      </div>

      {/* Header */}
      <div className="h-14 bg-opus-dark-900/50 backdrop-blur-xl border-b border-white/5 relative z-10">
        <div className="h-full px-6 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <button
              onClick={() => router.back()}
              className="text-gray-400 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            {/* Opus Icon and Studio Name */}
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center shadow-lg relative overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-br from-white/20 to-transparent" />
                <svg className="w-5 h-5 text-white relative z-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                </svg>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-bold gradient-text">Opus</span>
                <span className="text-gray-400">|</span>
                <span className="text-gray-300">{userName || 'Guest'}'s studio</span>
              </div>
            </div>
          </div>

          {/* Get Help Dropdown */}
          <div className="relative">
            <button
              onClick={() => setShowHelpDropdown(!showHelpDropdown)}
              className="flex items-center gap-2 px-4 py-2 bg-white/5 backdrop-blur-xl border border-white/10 hover:bg-white/10 transition-colors rounded-full text-white text-sm font-medium"
            >
              <MessageCircle className="w-4 h-4" />
              Get help
            </button>

            <AnimatePresence>
              {showHelpDropdown && (
                <>
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="fixed inset-0 z-40"
                    onClick={() => setShowHelpDropdown(false)}
                  />
                  <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    className="absolute top-full right-0 mt-2 w-56 bg-opus-dark-800/95 backdrop-blur-2xl border border-white/20 rounded-xl shadow-2xl overflow-hidden z-50"
                  >
                    <button className="w-full flex items-center gap-3 px-4 py-3 hover:bg-white/10 transition-colors text-left text-white">
                      <MessageCircle className="w-5 h-5" />
                      <span className="font-medium">Chat support</span>
                    </button>
                    <button className="w-full flex items-center gap-3 px-4 py-3 hover:bg-white/10 transition-colors text-left text-white border-t border-white/10">
                      <HelpCircle className="w-5 h-5" />
                      <span className="font-medium">How to connect</span>
                    </button>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Main Content - Centered */}
      <div className="flex-1 flex items-center justify-center px-8 py-4 relative z-10">
        <div className="max-w-5xl w-full">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-center">
            {/* Left Column - User Info & Controls */}
            <div className="space-y-3">
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5 }}
              >
                <p className="text-sm text-gray-400 mb-0.5">
                  You're about to join as a {userRole}
                  {!stream && ' and will not be recorded'}
                </p>
                <h2 className="text-2xl font-bold text-white mb-1">
                  Let's get you inside
                </h2>
              </motion.div>

              {/* User Name Input & Role */}
              <div className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-2xl p-3">
                <div className="flex items-center justify-between">
                  <input
                    type="text"
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    className="flex-1 bg-transparent text-lg font-medium text-white outline-none border-none"
                    placeholder="Enter your name"
                    disabled={userRole === 'host'}
                  />
                  <div className="px-3 py-1 bg-opus-purple-600/20 border border-opus-purple-500/30 rounded-full text-opus-purple-400 text-sm font-medium capitalize">
                    {userRole}
                  </div>
                </div>
              </div>

              {/* Headphones Toggle */}
              <div className="space-y-2">
                <div className="flex gap-2">
                  <button
                    onClick={() => handleHeadphonesToggle(false)}
                    className={`flex-1 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
                      !usingHeadphones
                        ? 'bg-opus-purple-600 text-white shadow-lg shadow-opus-purple-600/30 border-2 border-opus-purple-500'
                        : 'bg-opus-dark-800 border-2 border-white/10 text-gray-300 hover:bg-opus-dark-700'
                    }`}
                  >
                    I am not using headphones
                  </button>
                  <button
                    onClick={() => handleHeadphonesToggle(true)}
                    className={`flex-1 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
                      usingHeadphones
                        ? 'bg-opus-purple-600 text-white shadow-lg shadow-opus-purple-600/30 border-2 border-opus-purple-500'
                        : 'bg-opus-dark-800 border-2 border-white/10 text-gray-300 hover:bg-opus-dark-700'
                    }`}
                  >
                    I am using headphones
                  </button>
                </div>
                <p className="text-xs text-gray-500 text-center">
                  Echo cancellation will be applied automatically
                </p>
              </div>

              {/* Join Studio or Allow Access Button */}
              {stream ? (
                <button
                  onClick={handleJoinStudio}
                  disabled={isJoining}
                  className="w-full py-3 bg-opus-purple-600 hover:bg-opus-purple-700 disabled:bg-gray-700 disabled:cursor-not-allowed text-white rounded-xl font-semibold text-base transition-all disabled:opacity-50 shadow-lg shadow-opus-purple-600/30"
                >
                  {isJoining ? 'Joining...' : 'Continue'}
                </button>
              ) : (
                <button
                  onClick={handleAllowAccess}
                  className="w-full py-3 bg-opus-purple-600 hover:bg-opus-purple-700 text-white rounded-xl font-semibold text-base transition-all shadow-lg shadow-opus-purple-600/30"
                >
                  Allow Access
                </button>
              )}

              {/* Role info - no toggle for guests */}
              <div className="text-center text-xs">
                <span className="text-gray-500">
                  {userRole === 'host'
                    ? 'You are the host of this session'
                    : userRole === 'producer'
                    ? 'You have been invited as a producer'
                    : 'You are joining as a guest'}
                </span>
              </div>
            </div>

            {/* Right Column - Video Preview & Device Settings */}
            <div className="space-y-3">
              <VideoPreview
                stream={stream}
                cameraEnabled={cameraEnabled}
                microphoneEnabled={microphoneEnabled}
                onToggleCamera={toggleCamera}
                onToggleMicrophone={toggleMicrophone}
                quality={getQualityLabel()}
              />

              {/* Device Selectors Container */}
              <div className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-2xl p-3 space-y-2">
                <DeviceSelector
                  type="camera"
                  devices={cameras}
                  selectedDevice={selectedCamera}
                  onSelect={(deviceId) => {
                    selectCamera(deviceId);
                    requestMediaStream(true, microphoneEnabled);
                  }}
                  disabled={!cameraEnabled}
                />

                <DeviceSelector
                  type="microphone"
                  devices={microphones}
                  selectedDevice={selectedMicrophone}
                  onSelect={(deviceId) => {
                    selectMicrophone(deviceId);
                    requestMediaStream(cameraEnabled, true);
                  }}
                  disabled={!microphoneEnabled}
                />

                <DeviceSelector
                  type="speaker"
                  devices={speakers}
                  selectedDevice={selectedSpeaker}
                  onSelect={selectSpeaker}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Permission Modal */}
      <PermissionModal
        isOpen={showPermissionModal}
        onClose={() => setShowPermissionModal(false)}
      />
    </div>
  );
}
