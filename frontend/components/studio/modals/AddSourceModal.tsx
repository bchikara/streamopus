'use client';

import { logger } from '@/lib/logger';

import { useState, useEffect, useCallback } from 'react';
import { X, Video, Mic, Check, type LucideIcon } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface AddSourceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddSource: (sourceType: string, config: unknown) => void;
}

interface SourceType {
  id: string;
  name: string;
  icon: LucideIcon;
  description: string;
  deviceKind: 'videoinput' | 'audioinput';
}

const SOURCE_TYPES: SourceType[] = [
  {
    id: 'video-capture',
    name: 'Video Capture Device',
    icon: Video,
    description: 'Add camera, HDMI capture card, or webcam',
    deviceKind: 'videoinput',
  },
  {
    id: 'audio-input',
    name: 'Audio Input Capture',
    icon: Mic,
    description: 'Add microphone or audio interface',
    deviceKind: 'audioinput',
  },
];

export default function AddSourceModal({ isOpen, onClose, onAddSource }: AddSourceModalProps) {
  const [selectedSource, setSelectedSource] = useState<SourceType | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState('');
  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState('');
  const [includeAudio, setIncludeAudio] = useState(true);
  const [sourceName, setSourceName] = useState('');

  const enumerateDevices = useCallback(async () => {
    try {
      await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      const allDevices = await navigator.mediaDevices.enumerateDevices();

      if (selectedSource?.deviceKind === 'videoinput') {
        const videos = allDevices.filter(d => d.kind === 'videoinput');
        const audios = allDevices.filter(d => d.kind === 'audioinput');
        setVideoDevices(videos);
        setAudioDevices(audios);
        if (videos.length > 0) setSelectedVideoDeviceId(videos[0].deviceId);
        if (audios.length > 0) setSelectedAudioDeviceId(audios[0].deviceId);
      } else if (selectedSource?.deviceKind === 'audioinput') {
        const audios = allDevices.filter(d => d.kind === 'audioinput');
        setAudioDevices(audios);
        if (audios.length > 0) setSelectedAudioDeviceId(audios[0].deviceId);
      }
    } catch (error) {
      logger.error('Error enumerating devices:', error);
    }
  }, [selectedSource]);

  useEffect(() => {
    if (isOpen && selectedSource) {
      enumerateDevices();
    }
  }, [isOpen, selectedSource, enumerateDevices]);

  const handleSelectSource = (source: SourceType) => {
    setSelectedSource(source);
    setSourceName(source.name);
  };

  const handleAddSource = () => {
    if (!selectedSource) return;

    const config = {
      sourceType: selectedSource.id,
      sourceName: sourceName || selectedSource.name,
      videoDeviceId: selectedSource.deviceKind === 'videoinput' ? selectedVideoDeviceId : undefined,
      audioDeviceId: selectedSource.deviceKind === 'videoinput' && includeAudio ? selectedAudioDeviceId :
                     selectedSource.deviceKind === 'audioinput' ? selectedAudioDeviceId : undefined,
      includeAudio: selectedSource.deviceKind === 'videoinput' ? includeAudio : undefined,
    };

    onAddSource(selectedSource.id, config);
    handleClose();
  };

  const handleClose = () => {
    setSelectedSource(null);
    setSelectedVideoDeviceId('');
    setSelectedAudioDeviceId('');
    setSourceName('');
    setIncludeAudio(true);
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/40 backdrop-blur-md z-40"
            onClick={handleClose}
          />

          {/* Modal - Glassy sidebar style */}
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 300 }}
            className="fixed right-0 top-0 bottom-0 w-full max-w-xl bg-[#1a1d2e]/90 backdrop-blur-2xl border-l border-white/10 shadow-2xl z-50 overflow-y-auto"
          >
        {/* Header */}
        <div className="sticky top-0 bg-[#1a1d2e]/95 backdrop-blur-xl border-b border-white/10 p-6 flex items-center justify-between z-10">
          <div>
            <h2 className="text-xl font-bold text-white">Add Source</h2>
            <p className="text-sm text-gray-400 mt-1">
              {selectedSource ? 'Configure source settings' : 'Choose a source type'}
            </p>
          </div>
          <button
            onClick={handleClose}
            className="text-gray-400 hover:text-white transition-colors p-2 hover:bg-white/10 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6">
          <AnimatePresence mode="wait">
            {!selectedSource ? (
              // Source Type Selection
              <motion.div
                key="source-selection"
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.3 }}
                className="space-y-3"
              >
                {SOURCE_TYPES.map((source) => {
                  const Icon = source.icon;
                  return (
                    <motion.button
                      key={source.id}
                      onClick={() => handleSelectSource(source)}
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      className="w-full p-4 bg-white/5 hover:bg-white/10 border border-white/10 hover:border-opus-purple-600/50 rounded-xl transition-all text-left group"
                    >
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-opus-purple-600/20 to-opus-purple-700/20 border border-opus-purple-600/30 flex items-center justify-center group-hover:border-opus-purple-600/50 transition-all">
                          <Icon className="w-6 h-6 text-opus-purple-400" />
                        </div>
                        <div className="flex-1">
                          <div className="text-white font-medium">{source.name}</div>
                          <div className="text-sm text-gray-400 mt-0.5">{source.description}</div>
                        </div>
                        <div className="text-opus-purple-400 opacity-0 group-hover:opacity-100 transition-opacity">
                          →
                        </div>
                      </div>
                    </motion.button>
                  );
                })}
              </motion.div>
            ) : (
              // Source Configuration
              <motion.div
                key="source-configuration"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 20 }}
                transition={{ duration: 0.3 }}
                className="space-y-6"
              >
                {/* Selected Source Info */}
                <div className="p-4 bg-white/5 border border-white/10 rounded-xl">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-opus-purple-600/20 to-opus-purple-700/20 border border-opus-purple-600/30 flex items-center justify-center">
                      {(() => {
                        const Icon = selectedSource.icon;
                        return <Icon className="w-5 h-5 text-opus-purple-400" />;
                      })()}
                    </div>
                    <div>
                      <div className="text-white font-medium">{selectedSource.name}</div>
                      <div className="text-xs text-gray-400">{selectedSource.description}</div>
                    </div>
                  </div>
                </div>

                {/* Source Name Input */}
                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-2">
                    Source Name
                  </label>
                  <input
                    type="text"
                    value={sourceName}
                    onChange={(e) => setSourceName(e.target.value)}
                    placeholder={selectedSource.name}
                    className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white placeholder-gray-500 focus:border-opus-purple-600 focus:ring-2 focus:ring-opus-purple-600/20 focus:outline-none transition-all"
                  />
                </div>

                {/* Video Device Selection */}
                {selectedSource.deviceKind === 'videoinput' && (
                  <div>
                    <label className="block text-sm font-medium text-gray-300 mb-2">
                      Video Device
                    </label>
                    <select
                      value={selectedVideoDeviceId}
                      onChange={(e) => setSelectedVideoDeviceId(e.target.value)}
                      className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white focus:border-opus-purple-600 focus:ring-2 focus:ring-opus-purple-600/20 focus:outline-none transition-all appearance-none cursor-pointer"
                      style={{
                        backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='white'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M19 9l-7 7-7-7'%3E%3C/path%3E%3C/svg%3E")`,
                        backgroundRepeat: 'no-repeat',
                        backgroundPosition: 'right 1rem center',
                        backgroundSize: '1.25rem',
                      }}
                    >
                      {videoDevices.length === 0 ? (
                        <option>No video devices found</option>
                      ) : (
                        videoDevices.map((device, index) => (
                          <option key={device.deviceId} value={device.deviceId}>
                            {device.label || `Camera ${index + 1}`}
                          </option>
                        ))
                      )}
                    </select>
                    <p className="text-xs text-gray-500 mt-2">
                      Includes cameras, HDMI capture cards (Elgato, AverMedia), and webcams
                    </p>
                  </div>
                )}

                {/* Include Audio Toggle for Video */}
                {selectedSource.deviceKind === 'videoinput' && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    transition={{ duration: 0.3, delay: 0.1 }}
                  >
                    <div className="p-4 bg-white/5 border border-white/10 rounded-xl">
                      <div className="flex items-center justify-between">
                        <div className="flex-1">
                          <div className="text-white font-medium mb-1">Include Audio</div>
                          <div className="text-xs text-gray-400">Capture audio from selected device</div>
                        </div>
                        <button
                          onClick={() => setIncludeAudio(!includeAudio)}
                          className={`relative w-12 h-7 rounded-full transition-all ${
                            includeAudio ? 'bg-opus-purple-600' : 'bg-gray-600'
                          }`}
                        >
                          <motion.div
                            animate={{ x: includeAudio ? 20 : 2 }}
                            transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                            className="absolute top-1 w-5 h-5 bg-white rounded-full shadow-lg"
                          />
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}

                {/* Audio Device Selection (for video with audio or audio-only) */}
                <AnimatePresence>
                  {((selectedSource.deviceKind === 'videoinput' && includeAudio) ||
                    selectedSource.deviceKind === 'audioinput') && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.3 }}
                    >
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Audio Device
                      </label>
                      <select
                        value={selectedAudioDeviceId}
                        onChange={(e) => setSelectedAudioDeviceId(e.target.value)}
                        className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white focus:border-opus-purple-600 focus:ring-2 focus:ring-opus-purple-600/20 focus:outline-none transition-all appearance-none cursor-pointer"
                        style={{
                          backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='white'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M19 9l-7 7-7-7'%3E%3C/path%3E%3C/svg%3E")`,
                          backgroundRepeat: 'no-repeat',
                          backgroundPosition: 'right 1rem center',
                          backgroundSize: '1.25rem',
                        }}
                      >
                        {audioDevices.length === 0 ? (
                          <option>No audio devices found</option>
                        ) : (
                          audioDevices.map((device, index) => (
                            <option key={device.deviceId} value={device.deviceId}>
                              {device.label || `Microphone ${index + 1}`}
                            </option>
                          ))
                        )}
                      </select>
                      <p className="text-xs text-gray-500 mt-2">
                        Includes microphones and audio interfaces
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Action Buttons */}
                <div className="flex gap-3 pt-4">
                  <motion.button
                    onClick={() => setSelectedSource(null)}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    className="flex-1 px-6 py-3 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded-xl transition-all font-medium"
                  >
                    Back
                  </motion.button>
                  <motion.button
                    onClick={handleAddSource}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    className="flex-1 px-6 py-3 bg-gradient-to-r from-opus-purple-600 to-opus-purple-700 hover:from-opus-purple-700 hover:to-opus-purple-800 text-white rounded-xl transition-all font-medium shadow-lg shadow-opus-purple-600/20 flex items-center justify-center gap-2"
                  >
                    <Check className="w-4 h-4" />
                    Add Source
                  </motion.button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
