'use client';

import { useState } from 'react';
import { X, Settings, Zap, Plus, Trash2, Link2, Facebook, Twitch, Youtube, Radio } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface LiveStreamPanelProps {
  isOpen: boolean;
  onClose: () => void;
  userName?: string;
  sessionId?: string;
}

interface Destination {
  id: string;
  platform: 'youtube' | 'facebook' | 'twitch' | 'custom';
  name: string;
  rtmpUrl: string;
  streamKey: string;
  status: 'idle' | 'connecting' | 'live' | 'error';
  enabled: boolean;
}

export default function LiveStreamPanel({ isOpen, onClose, userName = 'User', sessionId }: LiveStreamPanelProps) {
  const [liveStreamToSocial, setLiveStreamToSocial] = useState(false);
  const [goLiveOnRiverside, setGoLiveOnRiverside] = useState(true);
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newDestination, setNewDestination] = useState({
    platform: 'youtube' as 'youtube' | 'facebook' | 'twitch' | 'custom',
    name: '',
    rtmpUrl: '',
    streamKey: '',
  });

  if (!isOpen) return null;

  const platformPresets = {
    youtube: {
      name: 'YouTube Live',
      rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2',
      icon: Youtube,
      color: 'bg-red-600',
    },
    twitch: {
      name: 'Twitch',
      rtmpUrl: 'rtmp://live.twitch.tv/app',
      icon: Twitch,
      color: 'bg-purple-600',
    },
    facebook: {
      name: 'Facebook Live',
      rtmpUrl: 'rtmps://live-api-s.facebook.com:443/rtmp',
      icon: Facebook,
      color: 'bg-blue-600',
    },
    custom: {
      name: 'Custom RTMP',
      rtmpUrl: '',
      icon: Radio,
      color: 'bg-gray-600',
    },
  };

  const handleAddDestination = () => {
    const preset = platformPresets[newDestination.platform];
    const destination: Destination = {
      id: Date.now().toString(),
      platform: newDestination.platform,
      name: newDestination.name || preset.name,
      rtmpUrl: newDestination.rtmpUrl || preset.rtmpUrl,
      streamKey: newDestination.streamKey,
      status: 'idle',
      enabled: false,
    };
    setDestinations([...destinations, destination]);
    setShowAddModal(false);
    setNewDestination({
      platform: 'youtube',
      name: '',
      rtmpUrl: '',
      streamKey: '',
    });
  };

  const toggleDestination = (id: string) => {
    setDestinations(destinations.map(d =>
      d.id === id ? { ...d, enabled: !d.enabled } : d
    ));
  };

  const removeDestination = (id: string) => {
    setDestinations(destinations.filter(d => d.id !== id));
  };

  return (
    <>
      {/* Backdrop with blur */}
      <div
        className="fixed inset-0 bg-black/40 backdrop-blur-md z-40 transition-opacity duration-300"
        onClick={onClose}
      />

      {/* Panel - Slide from right with glassy effect */}
      <div className={`fixed right-0 top-0 bottom-0 w-full max-w-lg bg-[#1a1d2e]/80 backdrop-blur-2xl border-l border-white/10 shadow-2xl z-50 overflow-y-auto transition-transform duration-300 ease-out ${
        isOpen ? 'translate-x-0' : 'translate-x-full'
      }`}>
        {/* Header */}
        <div className="sticky top-0 bg-[#1a1d2e]/90 backdrop-blur-xl border-b border-white/10 p-6 flex items-center justify-between z-10">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-bold text-white">Live stream</h2>
          </div>
          <div className="flex items-center gap-2">
            <button className="text-gray-400 hover:text-white transition-colors p-2">
              <Settings className="w-5 h-5" />
            </button>
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-white transition-colors p-2"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6">
          {/* Live stream to social */}
          <div className="space-y-3">
            <div className="flex items-start justify-between">
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <h3 className="text-white font-medium">Live stream to social</h3>
                  <div className="px-2 py-0.5 bg-green-500/20 border border-green-500/40 rounded text-green-400 text-xs font-semibold flex items-center gap-1">
                    <Zap className="w-3 h-3" />
                    PRO
                  </div>
                </div>
                <p className="text-gray-400 text-sm">
                  Connect destinations to start streaming to your social platforms.
                </p>
              </div>
              <button
                onClick={() => setLiveStreamToSocial(!liveStreamToSocial)}
                className={`relative w-14 h-8 rounded-full transition-colors flex-shrink-0 ml-4 ${
                  liveStreamToSocial ? 'bg-purple-600' : 'bg-gray-600'
                }`}
              >
                <div
                  className={`absolute top-1 w-6 h-6 bg-white rounded-full transition-transform ${
                    liveStreamToSocial ? 'right-1' : 'left-1'
                  }`}
                />
              </button>
            </div>

            {/* Destinations */}
            <div className="space-y-3 mt-4">
              {destinations.map((dest) => (
                <div
                  key={dest.id}
                  className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-xl p-4"
                >
                  <div className="flex items-center gap-3">
                    <div className={`w-12 h-12 rounded-full flex items-center justify-center ${
                      dest.platform === 'youtube'
                        ? 'bg-red-600 border-2 border-red-500'
                        : 'bg-blue-600 border-2 border-blue-500'
                    }`}>
                      {dest.platform === 'youtube' ? (
                        <svg className="w-6 h-6 text-white" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
                        </svg>
                      ) : (
                        <Facebook className="w-6 h-6 text-white" />
                      )}
                    </div>
                    <div className="flex-1">
                      <div className="text-white font-medium">{dest.name}</div>
                      <div className={`text-sm ${
                        dest.status === 'unmet-preconditions' ? 'text-red-400' : 'text-gray-400'
                      }`}>
                        {dest.status === 'unmet-preconditions' ? 'Unmet preconditions' : dest.platform === 'facebook' ? 'Facebook Profile' : 'YouTube Channel'}
                      </div>
                    </div>
                    <button
                      onClick={() => removeDestination(dest.id)}
                      className="text-gray-400 hover:text-red-400 transition-colors p-2"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                    <button
                      onClick={() => toggleDestination(dest.id)}
                      className={`relative w-14 h-8 rounded-full transition-colors ${
                        dest.enabled ? 'bg-purple-600' : 'bg-gray-600'
                      }`}
                    >
                      <div
                        className={`absolute top-1 w-6 h-6 bg-white rounded-full transition-transform ${
                          dest.enabled ? 'right-1' : 'left-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              ))}

              {/* Add Destination Button */}
              <button className="w-full bg-white/5 hover:bg-white/10 border border-white/10 text-white px-6 py-4 rounded-xl transition-all flex items-center justify-center gap-3">
                <Plus className="w-5 h-5" />
                <span className="font-medium">Add destination</span>
              </button>
            </div>
          </div>

          {/* Divider */}
          <div className="border-t border-white/10"></div>

          {/* Go live on Riverside */}
          <div className="space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex-1">
                <h3 className="text-white font-medium mb-1">Go live on Riverside</h3>
                <p className="text-gray-400 text-sm">
                  Invite audience members to watch your session live on Riverside.
                </p>
              </div>
              <button
                onClick={() => setGoLiveOnRiverside(!goLiveOnRiverside)}
                className={`relative w-14 h-8 rounded-full transition-colors flex-shrink-0 ml-4 ${
                  goLiveOnRiverside ? 'bg-purple-600' : 'bg-gray-600'
                }`}
              >
                <div
                  className={`absolute top-1 w-6 h-6 bg-white rounded-full transition-transform ${
                    goLiveOnRiverside ? 'right-1' : 'left-1'
                  }`}
                />
              </button>
            </div>

            {/* Riverside Link Card */}
            <div className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-xl p-4">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-12 h-12 bg-gradient-to-br from-purple-500 to-pink-500 rounded-full flex items-center justify-center">
                  <svg className="w-6 h-6 text-white" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2L2 7v10c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-10-5z"/>
                  </svg>
                </div>
                <div className="flex-1">
                  <div className="text-white font-medium">Go live on Riverside</div>
                  <div className="text-gray-400 text-sm">{userName}'s Stu...</div>
                </div>
              </div>

              <div className="bg-[#2a2d3e] border border-white/10 rounded-lg p-3 flex items-center gap-3">
                <input
                  type="text"
                  value="https://riverside.fm/studio/vipul..."
                  readOnly
                  className="flex-1 bg-transparent text-gray-300 text-sm outline-none font-mono"
                />
                <button className="text-gray-400 hover:text-white transition-colors">
                  <Link2 className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Upgrade Banner */}
            <div className="bg-gradient-to-r from-purple-600/20 to-pink-600/20 border border-purple-500/30 rounded-xl p-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Zap className="w-5 h-5 text-yellow-400" />
                <span className="text-white font-medium">Need more streaming power?</span>
              </div>
              <button className="px-4 py-2 bg-yellow-500 hover:bg-yellow-600 text-black font-semibold rounded-lg transition-colors">
                Upgrade
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
