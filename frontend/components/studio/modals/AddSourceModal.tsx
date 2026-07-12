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
            className="fixed right-0 top-0 bottom-0 w-full max-w-xl bg-cue-overlay backdrop-blur-2xl border-l border-white/[0.08] shadow-cue-panel z-50 overflow-y-auto"
          >
        {/* Header */}
        <div className="sticky top-0 bg-cue-overlay backdrop-blur-xl border-b border-white/[0.08] p-6 flex items-center justify-between z-10">
          <div>
            <h2 className="text-xl font-bold text-cue-text">Add Source</h2>
            <p className="text-sm text-cue-muted mt-1">
              {selectedSource ? 'Configure source settings' : 'Choose a source type'}
            </p>
          </div>
          <button
            onClick={handleClose}
            className="text-cue-muted hover:text-cue-text transition-colors p-2 hover:bg-white/10 rounded-cue"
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
                      className="w-full p-4 bg-white/5 hover:bg-white/10 border border-white/[0.08] hover:border-cue-lime/25 rounded-cue-lg transition-all text-left group"
                    >
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 rounded-cue-lg bg-cue-lime/15 border border-cue-lime/25 flex items-center justify-center group-hover:border-cue-lime/30 transition-all">
                          <Icon className="w-6 h-6 text-cue-lime" />
                        </div>
                        <div className="flex-1">
                          <div className="text-cue-text font-medium">{source.name}</div>
                          <div className="text-sm text-cue-muted mt-0.5">{source.description}</div>
                        </div>
                        <div className="text-cue-lime opacity-0 group-hover:opacity-100 transition-opacity">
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
                <div className="p-4 bg-white/5 border border-white/[0.08] rounded-cue-lg">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-cue bg-cue-lime/15 border border-cue-lime/25 flex items-center justify-center">
                      {(() => {
                        const Icon = selectedSource.icon;
                        return <Icon className="w-5 h-5 text-cue-lime" />;
                      })()}
                    </div>
                    <div>
                      <div className="text-cue-text font-medium">{selectedSource.name}</div>
                      <div className="text-xs text-cue-muted">{selectedSource.description}</div>
                    </div>
                  </div>
                </div>

                {/* Source Name Input */}
                <div>
                  <label className="block text-sm font-medium text-cue-text mb-2">
                    Source Name
                  </label>
                  <input
                    type="text"
                    value={sourceName}
                    onChange={(e) => setSourceName(e.target.value)}
                    placeholder={selectedSource.name}
                    className="w-full px-4 py-3 bg-white/5 border border-white/[0.08] rounded-cue-lg text-cue-text placeholder-cue-faint focus:border-cue-lime focus:ring-2 focus:ring-cue-lime/20 focus:outline-none transition-all"
                  />
                </div>

                {/* Video Device Selection */}
                {selectedSource.deviceKind === 'videoinput' && (
                  <div>
                    <label className="block text-sm font-medium text-cue-text mb-2">
                      Video Device
                    </label>
                    <select
                      value={selectedVideoDeviceId}
                      onChange={(e) => setSelectedVideoDeviceId(e.target.value)}
                      className="w-full px-4 py-3 bg-white/5 border border-white/[0.08] rounded-cue-lg text-cue-text focus:border-cue-lime focus:ring-2 focus:ring-cue-lime/20 focus:outline-none transition-all appearance-none cursor-pointer"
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
                    <p className="text-xs text-cue-faint mt-2">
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
                    <div className="p-4 bg-white/5 border border-white/[0.08] rounded-cue-lg">
                      <div className="flex items-center justify-between">
                        <div className="flex-1">
                          <div className="text-cue-text font-medium mb-1">Include Audio</div>
                          <div className="text-xs text-cue-muted">Capture audio from selected device</div>
                        </div>
                        <button
                          onClick={() => setIncludeAudio(!includeAudio)}
                          className={`relative w-12 h-7 rounded-full transition-all ${
                            includeAudio ? 'bg-cue-lime' : 'bg-cue-raised'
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
                      <label className="block text-sm font-medium text-cue-text mb-2">
                        Audio Device
                      </label>
                      <select
                        value={selectedAudioDeviceId}
                        onChange={(e) => setSelectedAudioDeviceId(e.target.value)}
                        className="w-full px-4 py-3 bg-white/5 border border-white/[0.08] rounded-cue-lg text-cue-text focus:border-cue-lime focus:ring-2 focus:ring-cue-lime/20 focus:outline-none transition-all appearance-none cursor-pointer"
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
                      <p className="text-xs text-cue-faint mt-2">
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
                    className="flex-1 px-6 py-3 bg-white/5 hover:bg-white/10 border border-white/[0.08] text-cue-text rounded-cue-lg transition-all font-medium"
                  >
                    Back
                  </motion.button>
                  <motion.button
                    onClick={handleAddSource}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    className="flex-1 px-6 py-3 bg-cue-lime hover:bg-cue-lime text-cue-bg rounded-cue-lg transition-all font-medium shadow-cue-card flex items-center justify-center gap-2"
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
