'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState, useRef } from 'react';
import { useAuth } from '@/contexts/auth/AuthContext';

export default function StudioSetupPage() {
  const params = useParams();
  const router = useRouter();
  const studioId = params.studioId as string;
  const { user } = useAuth();

  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<{
    cameras: MediaDeviceInfo[];
    microphones: MediaDeviceInfo[];
    speakers: MediaDeviceInfo[];
  }>({ cameras: [], microphones: [], speakers: [] });

  const [selectedCamera, setSelectedCamera] = useState<string>('');
  const [selectedMicrophone, setSelectedMicrophone] = useState<string>('');
  const [selectedSpeaker, setSelectedSpeaker] = useState<string>('');
  const [useHeadphones, setUseHeadphones] = useState(false);
  const [isHost, setIsHost] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);

  // Determine if user is host (creator of the session)
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const role = urlParams.get('role');
    setIsHost(role === 'host');
  }, []);

  // Get available media devices
  useEffect(() => {
    const getDevices = async () => {
      try {
        const deviceList = await navigator.mediaDevices.enumerateDevices();

        const cameras = deviceList.filter(d => d.kind === 'videoinput');
        const microphones = deviceList.filter(d => d.kind === 'audioinput');
        const speakers = deviceList.filter(d => d.kind === 'audiooutput');

        setDevices({ cameras, microphones, speakers });

        // Set defaults
        if (cameras.length > 0) setSelectedCamera(cameras[0].deviceId);
        if (microphones.length > 0) setSelectedMicrophone(microphones[0].deviceId);
        if (speakers.length > 0) setSelectedSpeaker(speakers[0].deviceId);
      } catch (error) {
        console.error('Error getting devices:', error);
      }
    };

    getDevices();
  }, []);

  // Get preview stream
  useEffect(() => {
    const getPreview = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: selectedCamera ? { deviceId: { exact: selectedCamera } } : true,
          audio: selectedMicrophone ? { deviceId: { exact: selectedMicrophone } } : true,
        });

        setPreviewStream(stream);

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      } catch (error) {
        console.error('Error getting preview:', error);
      }
    };

    if (selectedCamera && selectedMicrophone) {
      getPreview();
    }

    return () => {
      if (previewStream) {
        previewStream.getTracks().forEach(track => track.stop());
      }
    };
  }, [selectedCamera, selectedMicrophone]);

  const handleContinue = () => {
    // Stop preview stream
    if (previewStream) {
      previewStream.getTracks().forEach(track => track.stop());
    }

    // Navigate to studio
    if (isHost) {
      router.push(`/studio/${studioId}/host`);
    } else {
      router.push(`/studio/${studioId}/guest`);
    }
  };

  const guestInviteLink = `${window.location.origin}/studio/${studioId}?role=guest`;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(guestInviteLink);
    // You can add a toast notification here
    alert('Invite link copied to clipboard!');
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] flex items-center justify-center p-6">
      <div className="max-w-6xl w-full flex gap-8">
        {/* Left Side - Setup Form */}
        <div className="flex-1 flex flex-col justify-center">
          <div className="mb-8">
            <p className="text-gray-400 text-sm mb-2">
              You're about to join as a {isHost ? 'host' : 'guest'}
            </p>
            <h1 className="text-white text-4xl font-bold mb-2">
              Let's get you inside
            </h1>
          </div>

          {/* User Info */}
          <div className="mb-6">
            <div className="flex items-center justify-between bg-gray-900 border border-gray-800 rounded-lg px-4 py-3">
              <span className="text-white font-medium">
                {user?.name || user?.username || 'User'}
              </span>
              <span className="px-3 py-1 bg-[#FF6600] text-white text-xs rounded-full font-semibold">
                {isHost ? 'Host' : 'Guest'}
              </span>
            </div>
          </div>

          {/* Headphones Toggle */}
          <div className="mb-6 flex gap-3">
            <button
              onClick={() => setUseHeadphones(false)}
              className={`flex-1 py-3 rounded-lg font-medium transition-colors ${
                !useHeadphones
                  ? 'bg-[#7C3AED] text-white'
                  : 'bg-gray-900 text-gray-400 border border-gray-800'
              }`}
            >
              I am not using headphones
            </button>
            <button
              onClick={() => setUseHeadphones(true)}
              className={`flex-1 py-3 rounded-lg font-medium transition-colors ${
                useHeadphones
                  ? 'bg-[#7C3AED] text-white'
                  : 'bg-gray-900 text-gray-400 border border-gray-800'
              }`}
            >
              I am using headphones
            </button>
          </div>

          {!useHeadphones && (
            <p className="text-sm text-gray-500 mb-6">
              Echo cancellation will be applied automatically
            </p>
          )}

          {/* Device Selectors */}
          <div className="space-y-4 mb-8">
            {/* Camera */}
            <div className="bg-gray-900 border border-gray-800 rounded-lg px-4 py-3">
              <div className="flex items-center gap-3">
                <svg className="w-5 h-5 text-gray-400" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M2 6a2 2 0 012-2h6a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V6zM14.553 7.106A1 1 0 0014 8v4a1 1 0 00.553.894l2 1A1 1 0 0018 13V7a1 1 0 00-1.447-.894l-2 1z" />
                </svg>
                <select
                  value={selectedCamera}
                  onChange={(e) => setSelectedCamera(e.target.value)}
                  className="flex-1 bg-transparent text-white outline-none"
                >
                  {devices.cameras.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label || 'Camera'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Microphone */}
            <div className="bg-gray-900 border border-gray-800 rounded-lg px-4 py-3">
              <div className="flex items-center gap-3">
                <svg className="w-5 h-5 text-gray-400" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M7 4a3 3 0 016 0v4a3 3 0 11-6 0V4zm4 10.93A7.001 7.001 0 0017 8a1 1 0 10-2 0A5 5 0 015 8a1 1 0 00-2 0 7.001 7.001 0 006 6.93V17H6a1 1 0 100 2h8a1 1 0 100-2h-3v-2.07z" clipRule="evenodd" />
                </svg>
                <select
                  value={selectedMicrophone}
                  onChange={(e) => setSelectedMicrophone(e.target.value)}
                  className="flex-1 bg-transparent text-white outline-none"
                >
                  {devices.microphones.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label || 'Microphone'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Speaker */}
            <div className="bg-gray-900 border border-gray-800 rounded-lg px-4 py-3">
              <div className="flex items-center gap-3">
                <svg className="w-5 h-5 text-gray-400" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M9.383 3.076A1 1 0 0110 4v12a1 1 0 01-1.707.707L4.586 13H2a1 1 0 01-1-1V8a1 1 0 011-1h2.586l3.707-3.707a1 1 0 011.09-.217zM14.657 2.929a1 1 0 011.414 0A9.972 9.972 0 0119 10a9.972 9.972 0 01-2.929 7.071 1 1 0 01-1.414-1.414A7.971 7.971 0 0017 10c0-2.21-.894-4.208-2.343-5.657a1 1 0 010-1.414zm-2.829 2.828a1 1 0 011.415 0A5.983 5.983 0 0115 10a5.984 5.984 0 01-1.757 4.243 1 1 0 01-1.415-1.415A3.984 3.984 0 0013 10a3.983 3.983 0 00-1.172-2.828 1 1 0 010-1.415z" clipRule="evenodd" />
                </svg>
                <select
                  value={selectedSpeaker}
                  onChange={(e) => setSelectedSpeaker(e.target.value)}
                  className="flex-1 bg-transparent text-white outline-none"
                >
                  {devices.speakers.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label || 'Speaker'}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Continue Button */}
          <button
            onClick={handleContinue}
            className="w-full py-4 bg-[#7C3AED] hover:bg-[#6D28D9] text-white rounded-lg font-semibold transition-colors mb-4"
          >
            Continue
          </button>

          {/* Join as Producer Link (for hosts) */}
          {isHost && (
            <div className="text-center">
              <button
                onClick={() => setShowInviteModal(true)}
                className="text-[#7C3AED] hover:text-[#6D28D9] text-sm font-medium"
              >
                Invite guests
              </button>
            </div>
          )}
        </div>

        {/* Right Side - Video Preview */}
        <div className="flex-1 flex flex-col justify-center">
          <div className="relative bg-[#1A1A1A] rounded-2xl overflow-hidden aspect-video">
            {/* Video Preview */}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />

            {/* Overlay Controls */}
            <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
              <div className="px-3 py-1 bg-black/50 backdrop-blur-sm rounded-full text-white text-sm">
                1080p / 30fps
              </div>
              <button className="px-4 py-2 bg-black/50 backdrop-blur-sm rounded-full text-white text-sm flex items-center gap-2 hover:bg-black/70 transition-colors">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
                Effects
              </button>
            </div>

            {/* Bottom Controls */}
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-3">
              <button className="p-3 bg-black/50 backdrop-blur-sm rounded-full text-white hover:bg-black/70 transition-colors">
                <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M7 4a3 3 0 016 0v4a3 3 0 11-6 0V4zm4 10.93A7.001 7.001 0 0017 8a1 1 0 10-2 0A5 5 0 015 8a1 1 0 00-2 0 7.001 7.001 0 006 6.93V17H6a1 1 0 100 2h8a1 1 0 100-2h-3v-2.07z" clipRule="evenodd" />
                </svg>
              </button>
              <button className="p-3 bg-black/50 backdrop-blur-sm rounded-full text-white hover:bg-black/70 transition-colors">
                <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M2 6a2 2 0 012-2h6a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V6zM14.553 7.106A1 1 0 0014 8v4a1 1 0 00.553.894l2 1A1 1 0 0018 13V7a1 1 0 00-1.447-.894l-2 1z" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Invite Modal */}
      {showInviteModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-6 z-50">
          <div className="bg-gray-900 rounded-2xl p-8 max-w-md w-full border border-gray-800">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-white text-2xl font-bold">Invite Guests</h2>
              <button
                onClick={() => setShowInviteModal(false)}
                className="text-gray-400 hover:text-white"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <p className="text-gray-400 mb-6">
              Share this link with guests to invite them to join your studio session.
            </p>

            {/* Invite Link */}
            <div className="bg-gray-800 border border-gray-700 rounded-lg p-4 mb-4 break-all">
              <code className="text-[#FF6600] text-sm">{guestInviteLink}</code>
            </div>

            {/* Copy Button */}
            <button
              onClick={handleCopyLink}
              className="w-full py-3 bg-[#7C3AED] hover:bg-[#6D28D9] text-white rounded-lg font-semibold transition-colors flex items-center justify-center gap-2"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              Copy Invite Link
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
