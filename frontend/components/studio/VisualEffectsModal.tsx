'use client';

import { API_BASE_URL } from '@/lib/api-config';
import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Plus, Sparkles, Wand2, Layers } from 'lucide-react';
import { useCallback } from 'react';
import { supportsModernBackgroundProcessors } from '@livekit/track-processors';
import type { VideoEffect, ChromaSettings } from '@/types/media';


function authHeaders(): HeadersInit {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
import { useToast } from '@/contexts/ToastContext';

// Predefined blur levels — rendered as a segmented pill row (no busy cards).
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

const DEFAULT_CHROMA: Required<Pick<ChromaSettings, 'similarity' | 'smoothness'>> = {
  similarity: 0.4,
  smoothness: 0.08,
};

interface VisualEffectsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyEffect: (effect: VideoEffect) => void;
  currentEffect?: VideoEffect;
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
  const customBackgroundsRef = useRef<{ id: string; url: string; name: string }[]>([]);

  const [selectedBlur, setSelectedBlur] = useState<string>(() => {
    if (currentEffect?.type === 'blur' && currentEffect.value) {
      return BLUR_LEVELS.find(b => b.value === currentEffect.value)?.id || 'none';
    }
    return 'none';
  });
  const [selectedBackground, setSelectedBackground] = useState<string | null>(
    currentEffect?.type === 'background' ? currentEffect.value : null
  );
  const [chromaOn, setChromaOn] = useState<boolean>(currentEffect?.type === 'chroma');
  const [chroma, setChroma] = useState<ChromaSettings>({
    similarity: currentEffect?.chroma?.similarity ?? DEFAULT_CHROMA.similarity,
    smoothness: currentEffect?.chroma?.smoothness ?? DEFAULT_CHROMA.smoothness,
    backgroundUrl: currentEffect?.chroma?.backgroundUrl ?? null,
  });

  const [customBackgrounds, setCustomBackgrounds] = useState<{ id: string; url: string; name: string }[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [, setLoadingBackgrounds] = useState(false);

  const fetchBackgrounds = useCallback(async () => {
    setLoadingBackgrounds(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/backgrounds`, {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!res.ok) return;
      const json = await res.json();
      const bgs = (json.data || []).map((bg: { url: string; name?: string }) => ({
        ...bg,
        url: bg.url.startsWith('http') ? bg.url : `${API_BASE_URL}${bg.url}`,
      }));
      customBackgroundsRef.current = bgs;
      setCustomBackgrounds(bgs);
    } catch {
      // non-fatal
    } finally {
      setLoadingBackgrounds(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) fetchBackgrounds();
  }, [isOpen, fetchBackgrounds]);

  // The modal does NOT run its own processor. The `stream` prop is ALREADY the
  // lobby's single processed stream (one pipeline for the whole screen), so we
  // just render it. Selecting an effect calls onApplyEffect → the lobby's lone
  // processor swaps — no second segmentation pipeline (was the stutter).
  const [livePreview] = useState(() => (typeof window !== 'undefined' ? supportsModernBackgroundProcessors() : false));

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream || !isOpen) return;
    video.srcObject = stream;
    video.play().catch(() => {});
    return () => { if (video) video.srcObject = null; };
  }, [stream, isOpen]);

  // --- selection handlers: the three effect types are mutually exclusive ---

  const handleBlurSelect = (blurId: string) => {
    setSelectedBlur(blurId);
    setSelectedBackground(null);
    setChromaOn(false);
    const blur = BLUR_LEVELS.find(b => b.id === blurId);
    onApplyEffect({ type: 'blur', value: blur?.value || '0' });
  };

  const handleBackgroundSelect = (backgroundId: string) => {
    setSelectedBackground(backgroundId);
    setSelectedBlur('none');
    setChromaOn(false);
    const allBackgrounds = [...VIRTUAL_BACKGROUNDS, ...customBackgroundsRef.current];
    const bg = allBackgrounds.find(b => b.id === backgroundId);
    onApplyEffect({ type: 'background', value: bg?.url || null });
  };

  const handleChromaToggle = () => {
    if (chromaOn) {
      setChromaOn(false);
      onApplyEffect({ type: 'blur', value: '0' });
    } else {
      setChromaOn(true);
      setSelectedBlur('none');
      setSelectedBackground(null);
      onApplyEffect({ type: 'chroma', value: null, chroma });
    }
  };

  const updateChroma = (patch: Partial<ChromaSettings>) => {
    const next = { ...chroma, ...patch };
    setChroma(next);
    if (chromaOn) onApplyEffect({ type: 'chroma', value: null, chroma: next });
  };

  const handleUploadBackground = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('name', file.name);
      const res = await fetch(`${API_BASE_URL}/api/backgrounds`, {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders(),
        body: formData,
      });
      if (!res.ok) throw new Error('Upload failed');
      const json = await res.json();
      await fetchBackgrounds();
      handleBackgroundSelect(json.data._id || json.data.id);
      showToast('success', 'Background uploaded successfully');
    } catch (error) {
      showToast('error', (error as Error).message || 'Failed to upload background');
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
      await fetch(`${API_BASE_URL}/api/backgrounds/${backgroundId}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: authHeaders(),
      });
      await fetchBackgrounds();
      if (selectedBackground === backgroundId) handleBlurSelect('none');
    } catch {
      // non-fatal
    }
  };

  const allBgs = [...VIRTUAL_BACKGROUNDS, ...customBackgrounds];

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
            initial={{ scale: 0.96, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-cue-overlay rounded-cue-xl shadow-cue-panel w-full max-w-5xl max-h-[90vh] overflow-hidden border border-white/10 flex flex-col"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-5 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-5 h-5 text-cue-lime" />
                <div>
                  <h2 className="text-lg font-semibold text-cue-text leading-tight">Visual effects</h2>
                  <p className="text-xs text-cue-muted">Effects appear live and in the recording.</p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="p-2 hover:bg-white/10 rounded-cue transition-colors"
              >
                <X className="w-5 h-5 text-cue-muted" />
              </button>
            </div>

            {/* Content — preview left (big), controls right (scroll) */}
            <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
              {/* Live preview */}
              <div className="lg:w-[52%] p-6 flex flex-col">
                <div className="relative w-full aspect-video bg-cue-raised rounded-cue-xl overflow-hidden border border-white/10">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover scale-x-[-1]"
                  />
                  {!stream && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <p className="text-cue-muted text-sm">Camera is off</p>
                    </div>
                  )}
                </div>
                <p className="text-xs text-cue-muted text-center mt-3">
                  {livePreview
                    ? 'Live preview — exactly how you’ll look in the session.'
                    : 'Preview shows raw camera. Effect applies when you go live.'}
                </p>
              </div>

              {/* Controls */}
              <div className="lg:w-[48%] lg:border-l border-white/10 overflow-y-auto px-6 py-6 space-y-7">
                {/* Blur — segmented pills */}
                <section>
                  <h3 className="text-sm font-medium text-cue-text mb-3">Blur</h3>
                  <div className="grid grid-cols-4 gap-2 p-1 bg-white/5 rounded-cue-lg border border-white/8">
                    {BLUR_LEVELS.map((b) => {
                      const active = !selectedBackground && !chromaOn && selectedBlur === b.id;
                      return (
                        <button
                          key={b.id}
                          onClick={() => handleBlurSelect(b.id)}
                          className={`py-2 rounded-cue text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 ${
                            active
                              ? 'bg-cue-lime text-cue-bg shadow-sm'
                              : 'text-cue-muted hover:text-cue-text hover:bg-white/5'
                          }`}
                        >
                          {b.label}
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Backgrounds */}
                <section>
                  <div className="flex items-center gap-2 mb-3">
                    <Layers className="w-4 h-4 text-cue-muted" />
                    <h3 className="text-sm font-medium text-cue-text">Backgrounds</h3>
                  </div>
                  <div className="grid grid-cols-4 gap-2.5">
                    <label className="aspect-video rounded-cue-lg border-2 border-dashed border-white/12 bg-white/5 hover:bg-white/10 transition-all flex flex-col items-center justify-center cursor-pointer">
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleUploadBackground}
                        className="hidden"
                        disabled={isUploading}
                      />
                      {isUploading ? (
                        <div className="w-5 h-5 border-2 border-cue-lime border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <Plus className="w-5 h-5 text-cue-muted" />
                      )}
                    </label>

                    {allBgs.map((bg) => {
                      const isCustom = customBackgrounds.some(c => c.id === bg.id);
                      return (
                        <div key={bg.id} className="relative group">
                          <button
                            onClick={() => handleBackgroundSelect(bg.id)}
                            className={`w-full aspect-video rounded-cue-lg border-2 transition-all relative overflow-hidden ${
                              selectedBackground === bg.id
                                ? 'border-cue-lime'
                                : 'border-white/10 hover:border-white/25'
                            }`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element -- background URL in aspect-video box; next/image needs remote-domain config */}
                            <img src={bg.url} alt={bg.name} className="w-full h-full object-cover" />
                            {selectedBackground === bg.id && (
                              <div className="absolute top-1 right-1 w-4 h-4 bg-cue-lime rounded-full flex items-center justify-center">
                                <svg className="w-2.5 h-2.5 text-cue-bg" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                </svg>
                              </div>
                            )}
                          </button>
                          {isCustom && (
                            <button
                              onClick={(e) => { e.stopPropagation(); handleDeleteBackground(bg.id); }}
                              className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-cue-danger rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-lg z-10"
                            >
                              <X className="w-3 h-3 text-white" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Green screen (chroma key) */}
                <section>
                  <div className="rounded-cue-lg border border-white/10 bg-white/[0.03] overflow-hidden">
                    <button
                      onClick={handleChromaToggle}
                      className="w-full flex items-center justify-between px-4 py-3.5 text-left hover:bg-white/[0.04] transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-cue bg-cue-lime/12 flex items-center justify-center">
                          <Wand2 className="w-4.5 h-4.5 text-cue-lime" />
                        </div>
                        <div>
                          <p className="text-sm font-medium text-cue-text">Green screen</p>
                          <p className="text-xs text-cue-muted">Key out a real green screen behind you</p>
                        </div>
                      </div>
                      {/* toggle */}
                      <span className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${chromaOn ? 'bg-cue-lime' : 'bg-white/15'}`}>
                        <span className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${chromaOn ? 'translate-x-5' : 'translate-x-0.5'}`} />
                      </span>
                    </button>

                    <AnimatePresence initial={false}>
                      {chromaOn && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="px-4 pb-4 pt-1 space-y-4 border-t border-white/8">
                            <Slider
                              label="Tolerance"
                              hint="How much green is removed"
                              value={chroma.similarity ?? DEFAULT_CHROMA.similarity}
                              min={0.1} max={0.7} step={0.01}
                              onChange={(v) => updateChroma({ similarity: v })}
                            />
                            <Slider
                              label="Edge smoothness"
                              hint="Feather the cut-out edge"
                              value={chroma.smoothness ?? DEFAULT_CHROMA.smoothness}
                              min={0} max={0.3} step={0.005}
                              onChange={(v) => updateChroma({ smoothness: v })}
                            />
                            <p className="text-[11px] leading-relaxed text-cue-faint">
                              Tip: green screen needs even lighting and a real green backdrop for clean edges. No backdrop? Use Blur or a Background above instead.
                            </p>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </section>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Slider({
  label, hint, value, min, max, step, onChange,
}: {
  label: string; hint: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <span className="text-xs font-medium text-cue-text">{label}</span>
        <span className="text-[11px] text-cue-faint">{hint}</span>
      </div>
      <input
        type="range"
        min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full h-1.5 rounded-full appearance-none cursor-pointer accent-cue-lime"
        style={{ background: `linear-gradient(to right, #C7F000 ${pct}%, rgba(255,255,255,0.12) ${pct}%)` }}
      />
    </div>
  );
}
