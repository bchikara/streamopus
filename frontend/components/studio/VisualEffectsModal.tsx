'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Upload, Plus } from 'lucide-react';
import { useQuery, useMutation } from '@apollo/client/react';
import { GET_USER_BACKGROUNDS, UPLOAD_BACKGROUND, DELETE_BACKGROUND } from '@/lib/graphql/backgrounds';
import { startEffectRendering } from '@/lib/videoEffects';
import { useToast } from '@/contexts/ToastContext';

interface VisualEffectsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyEffect: (effect: { type: 'blur' | 'background'; value: string | null }) => void;
  currentEffect?: { type: 'blur' | 'background'; value: string | null };
}

// Predefined blur levels
const BLUR_LEVELS = [
  { id: 'none', label: 'None', value: '0' },
  { id: 'light', label: 'Light', value: '8' },
  { id: 'medium', label: 'Medium', value: '16' },
  { id: 'heavy', label: 'Heavy', value: '24' },
];

// Predefined virtual backgrounds (you'll need to add actual images)
const VIRTUAL_BACKGROUNDS = [
  { id: '1', url: '/backgrounds/office-1.jpg', name: 'Modern Office' },
  { id: '2', url: '/backgrounds/office-2.jpg', name: 'Brick Office' },
  { id: '3', url: '/backgrounds/lounge.jpg', name: 'Purple Lounge' },
  { id: '4', url: '/backgrounds/coffee-shop.jpg', name: 'Coffee Shop' },
  { id: '5', url: '/backgrounds/library.jpg', name: 'Library' },
  { id: '6', url: '/backgrounds/modern-room.jpg', name: 'Modern Room' },
  { id: '7', url: '/backgrounds/kitchen.jpg', name: 'Kitchen' },
  { id: '8', url: '/backgrounds/living-room.jpg', name: 'Living Room' },
];

interface VisualEffectsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyEffect: (effect: { type: 'blur' | 'background'; value: string | null }) => void;
  currentEffect?: { type: 'blur' | 'background'; value: string | null };
  stream: MediaStream | null;
}

export default function VisualEffectsModal({
  isOpen,
  onClose,
  onApplyEffect,
  currentEffect,
  stream,
}: VisualEffectsModalProps) {
  const { showToast } = useToast();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const backgroundImageRef = useRef<HTMLImageElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const customBackgroundsRef = useRef<{ id: string; url: string; name: string }[]>([]);
  const [selectedBlur, setSelectedBlur] = useState<string>(() => {
    if (currentEffect?.type === 'blur' && currentEffect.value) {
      // Find blur level by value
      const blurLevel = BLUR_LEVELS.find(b => b.value === currentEffect.value);
      return blurLevel?.id || 'none';
    }
    return 'none';
  });
  const [selectedBackground, setSelectedBackground] = useState<string | null>(
    currentEffect?.type === 'background' ? currentEffect.value : null
  );
  const [customBackgrounds, setCustomBackgrounds] = useState<{ id: string; url: string; name: string }[]>([]);
  const [isUploading, setIsUploading] = useState(false);

  // Fetch user's saved backgrounds
  const { data: backgroundsData, refetch: refetchBackgrounds, loading: loadingBackgrounds, error: backgroundsError } = useQuery(GET_USER_BACKGROUNDS, {
    fetchPolicy: 'cache-and-network',
    skip: !isOpen, // Only fetch when modal is open
  });

  // Mutations
  const [uploadBackgroundMutation] = useMutation(UPLOAD_BACKGROUND);
  const [deleteBackgroundMutation] = useMutation(DELETE_BACKGROUND);

  useEffect(() => {
    if (backgroundsData?.userBackgrounds) {
      const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
      // Convert relative URLs to absolute URLs
      const backgroundsWithAbsoluteUrls = backgroundsData.userBackgrounds.map((bg: any) => ({
        ...bg,
        url: bg.url.startsWith('http') ? bg.url : `${API_BASE_URL}${bg.url}`
      }));
      customBackgroundsRef.current = backgroundsWithAbsoluteUrls;
      setCustomBackgrounds(backgroundsWithAbsoluteUrls);
    }
  }, [backgroundsData]);

  // Setup video preview
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream || !isOpen) return;

    video.srcObject = stream;

    // Ensure video plays
    const playPromise = video.play();
    if (playPromise !== undefined) {
      playPromise.catch(() => {
        // Silent fail - video play error
      });
    }

    return () => {
      if (video.srcObject) {
        video.srcObject = null;
      }
    };
  }, [stream, isOpen]);

  // Apply effects to preview canvas
  useEffect(() => {
    if (!videoRef.current || !canvasRef.current || !stream || !isOpen) {
      // Clear canvas if no stream
      if (canvasRef.current && !stream) {
        const ctx = canvasRef.current.getContext('2d');
        if (ctx && canvasRef.current.width > 0 && canvasRef.current.height > 0) {
          ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
        }
      }
      return;
    }

    // Wait for video to be ready
    const video = videoRef.current;
    const canvas = canvasRef.current;

    const handleLoadedData = async () => {
      if (!canvas || !video) return;

      // Wait for video to have dimensions
      if (video.videoWidth === 0 || video.videoHeight === 0) {
        setTimeout(handleLoadedData, 100);
        return;
      }


      // Cleanup previous rendering
      if (cleanupRef.current) {
        cleanupRef.current();
      }

      // Set canvas size to match video dimensions
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;

      // Determine current effect
      let effect: { type: 'blur' | 'background'; value: string | null };
      let backgroundImage: HTMLImageElement | undefined;

      if (selectedBackground) {
        const allBackgrounds = [...VIRTUAL_BACKGROUNDS, ...customBackgroundsRef.current];
        const bg = allBackgrounds.find(b => b.id === selectedBackground);
        if (bg) {
          // Load background image
          backgroundImage = new Image();
          backgroundImage.crossOrigin = 'anonymous';
          backgroundImage.src = bg.url;
          await new Promise((resolve, reject) => {
            backgroundImage!.onload = resolve;
            backgroundImage!.onerror = reject;
          }).catch(() => {
            backgroundImage = undefined;
          });
          backgroundImageRef.current = backgroundImage;
          effect = { type: 'background', value: bg.url };
        } else {
          effect = { type: 'blur', value: '0' };
        }
      } else {
        const blur = BLUR_LEVELS.find(b => b.id === selectedBlur);
        effect = { type: 'blur', value: blur?.value || '0' };
      }

      // Start rendering
      cleanupRef.current = startEffectRendering(
        video,
        canvas,
        effect,
        backgroundImage
      );
    };

    if (video.readyState >= 2 && video.videoWidth > 0) {
      handleLoadedData();
    } else {
      video.addEventListener('loadeddata', handleLoadedData);
      // Also listen for loadedmetadata as a backup
      video.addEventListener('loadedmetadata', handleLoadedData);
    }

    return () => {
      video.removeEventListener('loadeddata', handleLoadedData);
      video.removeEventListener('loadedmetadata', handleLoadedData);
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
    };
  }, [stream, isOpen, selectedBlur, selectedBackground]);

  const handleBlurSelect = (blurId: string) => {
    setSelectedBlur(blurId);
    setSelectedBackground(null);
    const blur = BLUR_LEVELS.find(b => b.id === blurId);
    onApplyEffect({ type: 'blur', value: blur?.value || '0' });
  };

  const handleBackgroundSelect = (backgroundId: string) => {
    setSelectedBackground(backgroundId);
    setSelectedBlur('none');
    const allBackgrounds = [...VIRTUAL_BACKGROUNDS, ...customBackgroundsRef.current];
    const bg = allBackgrounds.find(b => b.id === backgroundId);
    onApplyEffect({ type: 'background', value: bg?.url || null });
  };

  const handleRemoveBackground = () => {
    setSelectedBackground(null);
    setSelectedBlur('none');
    onApplyEffect({ type: 'blur', value: '0' });
  };

  const handleUploadBackground = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsUploading(true);

    try {
      // Upload using GraphQL mutation with file upload
      const { data } = await uploadBackgroundMutation({
        variables: {
          file,
          name: file.name,
        },
      });

      if (data?.uploadBackground) {
        // Refetch backgrounds to get the updated list
        await refetchBackgrounds();

        // Select the new background
        handleBackgroundSelect(data.uploadBackground.id);

        showToast('success', 'Background uploaded successfully');
      }
    } catch (error: any) {
      showToast('error', error.message || 'Failed to upload background');
      // Fallback: Use local URL temporarily
      const newBackground = {
        id: `temp-${Date.now()}`,
        url: URL.createObjectURL(file),
        name: file.name,
      };
      setCustomBackgrounds(prev => [...prev, newBackground]);
      handleBackgroundSelect(newBackground.id);
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteBackground = async (backgroundId: string) => {
    try {
      // Delete using GraphQL mutation
      await deleteBackgroundMutation({
        variables: { id: backgroundId },
      });

      // Refetch backgrounds to get the updated list
      await refetchBackgrounds();

      // If deleted background was selected, remove it
      if (selectedBackground === backgroundId) {
        handleRemoveBackground();
      }

    } catch (error) {
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-opus-dark-800/95 backdrop-blur-2xl rounded-2xl shadow-2xl w-full max-w-7xl max-h-[90vh] overflow-hidden border border-white/20 flex flex-col"
          >
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-white/10">
              <div>
                <h2 className="text-xl font-bold text-white">Visual effects</h2>
                <p className="text-sm text-gray-400 mt-1">
                  Any effects you add will appear in the final recording.
                </p>
              </div>
              <button
                onClick={onClose}
                className="p-2 hover:bg-white/10 rounded-lg transition-colors"
              >
                <X className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            {/* Content - Split Layout */}
            <div className="flex-1 flex overflow-hidden">
              {/* Left: Options - 40% */}
              <div className="w-[40%] overflow-y-auto p-6 space-y-6">
              {/* Blur Section */}
              <div>
                <h3 className="text-white font-semibold mb-3">Blur</h3>
                <div className="grid grid-cols-3 gap-3">
                  {BLUR_LEVELS.map((blur) => (
                    <button
                      key={blur.id}
                      onClick={() => handleBlurSelect(blur.id)}
                      className={`aspect-video rounded-xl border-2 transition-all flex flex-col items-center justify-center relative overflow-hidden ${
                        selectedBlur === blur.id && !selectedBackground
                          ? 'border-opus-purple-500 bg-opus-purple-500/10'
                          : 'border-white/10 bg-white/5 hover:bg-white/10'
                      }`}
                    >
                      {blur.id === 'none' ? (
                        <>
                          <svg className="w-10 h-10 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <circle cx="12" cy="12" r="10" strokeWidth="2" />
                            <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" strokeWidth="2" strokeLinecap="round" />
                          </svg>
                          <span className="text-xs text-gray-400 mt-1">None</span>
                        </>
                      ) : (
                        <>
                          <div className="grid grid-cols-3 gap-1 w-10">
                            {Array.from({ length: 9 }).map((_, i) => (
                              <div
                                key={i}
                                className="w-2.5 h-2.5 rounded-sm bg-white/30"
                                style={{
                                  filter: `blur(${parseInt(blur.value) / 5}px)`,
                                }}
                              />
                            ))}
                          </div>
                          <span className="text-xs text-gray-400 mt-1">{blur.label}</span>
                        </>
                      )}
                      {blur.id !== 'none' && selectedBlur === blur.id && !selectedBackground && (
                        <div className="absolute top-1 right-1 w-5 h-5 bg-opus-purple-500 rounded-full flex items-center justify-center">
                          <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                          </svg>
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {/* Backgrounds Section */}
              <div>
                <h3 className="text-white font-semibold mb-3">Backgrounds</h3>
                <div className="grid grid-cols-3 gap-3">
                  {/* Upload Custom Background */}
                  <label className="aspect-video rounded-xl border-2 border-dashed border-white/20 bg-white/5 hover:bg-white/10 transition-all flex flex-col items-center justify-center cursor-pointer relative overflow-hidden">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleUploadBackground}
                      className="hidden"
                      disabled={isUploading}
                    />
                    {isUploading ? (
                      <div className="w-6 h-6 border-2 border-opus-purple-500 border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <>
                        <Plus className="w-6 h-6 text-gray-400 mb-1" />
                        <span className="text-xs text-gray-400">Add</span>
                      </>
                    )}
                  </label>

                  {/* Virtual Backgrounds */}
                  {VIRTUAL_BACKGROUNDS.map((bg) => (
                    <button
                      key={bg.id}
                      onClick={() => handleBackgroundSelect(bg.id)}
                      className={`aspect-video rounded-xl border-2 transition-all relative overflow-hidden ${
                        selectedBackground === bg.id
                          ? 'border-opus-purple-500'
                          : 'border-white/10 hover:border-white/20'
                      }`}
                    >
                      <img
                        src={bg.url}
                        alt={bg.name}
                        className="w-full h-full object-cover"
                      />
                      {selectedBackground === bg.id && (
                        <div className="absolute top-1 right-1 w-5 h-5 bg-opus-purple-500 rounded-full flex items-center justify-center">
                          <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                          </svg>
                        </div>
                      )}
                    </button>
                  ))}

                  {/* Custom Uploaded Backgrounds */}
                  {customBackgrounds.map((bg) => (
                    <div key={bg.id} className="relative group">
                      <button
                        onClick={() => handleBackgroundSelect(bg.id)}
                        className={`w-full aspect-video rounded-xl border-2 transition-all relative overflow-hidden ${
                          selectedBackground === bg.id
                            ? 'border-opus-purple-500'
                            : 'border-white/10 hover:border-white/20'
                        }`}
                      >
                        <img
                          src={bg.url}
                          alt={bg.name}
                          className="w-full h-full object-cover"
                        />
                        {selectedBackground === bg.id && (
                          <div className="absolute top-1 right-1 w-5 h-5 bg-opus-purple-500 rounded-full flex items-center justify-center">
                            <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                            </svg>
                          </div>
                        )}
                      </button>
                      {/* Delete Button */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteBackground(bg.id);
                        }}
                        className="absolute -top-2 -right-2 w-6 h-6 bg-red-500 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-lg z-10"
                      >
                        <X className="w-4 h-4 text-white" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
</div>

              {/* Right: Live Preview - 60% */}
              <div className="w-[60%] border-l border-white/10 bg-white/5 p-6 flex flex-col relative">
                <h3 className="text-white font-semibold mb-4">Preview</h3>
                <div className="flex-1 flex items-center justify-center">
                  <div className="relative w-full aspect-video bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 rounded-2xl overflow-hidden border border-white/10">
                    {/* Hidden video element for source */}
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="hidden"
                    />
                    {/* Canvas for effect preview */}
                    <canvas
                      ref={canvasRef}
                      className="w-full h-full object-cover scale-x-[-1]"
                    />
                    {!stream && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <p className="text-gray-400">Camera is off</p>
                      </div>
                    )}
                  </div>
                </div>
                <p className="text-xs text-gray-400 text-center mt-4">
                  This is how you'll appear with the selected effect
                </p>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
