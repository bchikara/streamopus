'use client';

import { API_BASE_URL } from '@/lib/api-config';
import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Plus, Sparkles, Wand2, Layers } from 'lucide-react';
import { useCallback } from 'react';
import { BLUR_RADIUS, blurStrengthOf, browserEffectSupport, type EffectSupport } from '@/lib/video/cameraEffects';
import { RecordOriginalToggle } from '@/components/studio/RecordOriginalToggle';
import { CameraLookSection } from '@/components/studio/effects/CameraLookSection';
import { AutoFrameRow } from '@/components/studio/effects/AutoFrameToggle';
import { useCameraLook } from '@/hooks/useCameraLook';
import { Modal } from '@/components/cue/Modal';
import type { VideoEffect, ChromaSettings } from '@/types/media';


function authHeaders(): HeadersInit {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
import { tapeFontVars } from '@/components/tape/fonts';
import { useToast } from '@/contexts/ToastContext';

// Off, light and strong blur, like Google Meet's "slightly blur" / "blur" (lib/video/cameraEffects.ts BLUR_RADIUS).
const BLUR_LEVELS = [
  { id: 'none', label: 'Off', value: '0' },
  { id: 'light', label: 'Light', value: String(BLUR_RADIUS.light) },
  { id: 'strong', label: 'Strong', value: String(BLUR_RADIUS.strong) },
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
  /** In the studio during a take: "Record my original camera" cannot change. */
  recordingLocked?: boolean;
}

export default function VisualEffectsModal({
  isOpen,
  onClose,
  onApplyEffect,
  currentEffect,
  stream,
  recordingLocked = false,
}: VisualEffectsModalProps) {
  const { showToast } = useToast();
  const videoRef = useRef<HTMLVideoElement>(null);
  const customBackgroundsRef = useRef<{ id: string; url: string; name: string }[]>([]);

  const [selectedBlur, setSelectedBlur] = useState<string>(() => {
    if (currentEffect?.type === 'blur' && currentEffect.value) {
      const radius = Number(currentEffect.value);
      return Number.isFinite(radius) && radius > 0 ? blurStrengthOf(radius) : 'none';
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
  // Feature detection (lib/video/cameraEffects.ts): options this browser cannot run are hidden, with one calm line.
  const [support] = useState<EffectSupport>(() => browserEffectSupport());
  const { look, setLook } = useCameraLook();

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

  // `bare`: this is a two-pane layout (live preview beside scrolling controls)
  // with its own internal overflow, so Modal's Panel padding and title row would
  // fight it. Esc, focus trap, scroll lock and motion still come from Modal.
  return (
    <Modal open={isOpen} onClose={onClose} maxWidth="max-w-5xl" bare>
          <div className={`${tapeFontVars} flex max-h-[90vh] w-full flex-col overflow-hidden rounded-[24px] max-sm:max-h-[calc(100dvh-32px)] border-2 border-black bg-white font-tape text-black shadow-[0_6px_0_0_#000]`}>
            {/* Header */}
            <div className="flex items-center justify-between border-b border-black/10 px-6 py-5">
              <div className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000]"><Sparkles className="h-4 w-4" /></span>
                <div>
                  <h2 className="font-tape-display text-[22px] font-medium leading-tight">Visual effects</h2>
                  <p className="text-[13px] text-[#4A4E55]">Everyone sees them, and they are in the recording.</p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="rounded-full p-2 transition-colors hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
              >
                <X className="h-5 w-5 text-black" />
              </button>
            </div>

            {/* Content — preview left (big), controls right (scroll) */}
            <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
              {/* Live preview */}
              <div className="lg:w-[52%] p-6 flex flex-col">
                <div className="relative aspect-video w-full overflow-hidden rounded-[20px] border-2 border-black bg-black">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover scale-x-[-1]"
                  />
                  {!stream && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <p className="text-sm text-white/70">Camera is off</p>
                    </div>
                  )}
                </div>
                <p className="mt-3 text-center text-[13px] text-[#4A4E55]">
                  {support.ai !== 'none' || support.chroma || support.grade ? 'Live preview: exactly how you will look in the session.' : 'Your camera works as normal.'}
                </p>
              </div>

              {/* Controls */}
              <div className="space-y-7 overflow-y-auto border-black/10 px-6 py-6 lg:w-[48%] lg:border-l">
                {support.note && <p role="note" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-black">{support.note}</p>}

                {/* Blur — segmented pills */}
                {support.ai !== 'none' && (<>
                <section>
                  <h3 className="mb-3 text-[15px] font-semibold">Blur</h3>
                  <div className="grid grid-cols-3 gap-1 rounded-full border-[1.5px] border-black bg-white p-1">
                    {BLUR_LEVELS.map((b) => {
                      const active = !selectedBackground && !chromaOn && selectedBlur === b.id;
                      return (
                        <button
                          key={b.id}
                          onClick={() => handleBlurSelect(b.id)}
                          className={`rounded-full border-[1.5px] py-2 text-[13px] font-medium transition-colors focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-black ${
                            active
                              ? 'border-black bg-[#C7F000] text-black'
                              : 'border-transparent text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black'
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
                    <Layers className="h-4 w-4" />
                    <h3 className="text-[15px] font-semibold">Backgrounds</h3>
                  </div>
                  <div className="grid grid-cols-4 gap-2.5">
                    <label className="flex aspect-video cursor-pointer flex-col items-center justify-center rounded-[14px] border-2 border-dashed border-black/40 bg-[#F6F7F8] transition-colors hover:border-black hover:bg-white">
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleUploadBackground}
                        className="hidden"
                        disabled={isUploading}
                      />
                      {isUploading ? (
                        <div className="h-5 w-5 animate-spin rounded-full border-2 border-black border-t-transparent" />
                      ) : (
                        <Plus className="h-5 w-5" />
                      )}
                    </label>

                    {allBgs.map((bg) => {
                      const isCustom = customBackgrounds.some(c => c.id === bg.id);
                      return (
                        <div key={bg.id} className="relative group">
                          <button
                            onClick={() => handleBackgroundSelect(bg.id)}
                            className={`relative aspect-video w-full overflow-hidden rounded-[14px] transition-all ${
                              selectedBackground === bg.id
                                ? 'border-[3px] border-black shadow-[0_3px_0_0_#000]'
                                : 'border-[1.5px] border-black/15 hover:border-black'
                            }`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element -- background URL in aspect-video box; next/image needs remote-domain config */}
                            <img src={bg.url} alt={bg.name} className="w-full h-full object-cover" />
                            {selectedBackground === bg.id && (
                              <div className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full border-[1.5px] border-black bg-[#C7F000]">
                                <svg className="h-3 w-3 text-black" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                </svg>
                              </div>
                            )}
                          </button>
                          {isCustom && (
                            <button
                              onClick={(e) => { e.stopPropagation(); handleDeleteBackground(bg.id); }}
                              className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-cue-danger rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity shadow-lg z-10"
                            >
                              <X className="w-3 h-3 text-white" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>

                </>)}

                {/* Green screen (chroma key) */}
                {support.chroma && (
                <section>
                  <div className="overflow-hidden rounded-[18px] border-[1.5px] border-black bg-white">
                    <button
                      onClick={handleChromaToggle}
                      className="flex w-full items-center justify-between px-4 py-3.5 text-left transition-colors hover:bg-[#F6F7F8]"
                    >
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-full border-[1.5px] border-black bg-[#C7F000]">
                          <Wand2 className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-[15px] font-semibold">Green screen</p>
                          <p className="text-[13px] text-[#4A4E55]">Removes a real green backdrop behind you</p>
                        </div>
                      </div>
                      {/* toggle */}
                      <span className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors border-[1.5px] border-black ${chromaOn ? 'bg-[#C7F000]' : 'bg-[#E3E5E8]'}`}>
                        <span className={`inline-block h-4 w-4 transform rounded-full border-[1.5px] border-black bg-white transition-transform ${chromaOn ? 'translate-x-5' : 'translate-x-0.5'}`} />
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
                          <div className="space-y-4 border-t border-black/10 px-4 pb-4 pt-3">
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
                            <p className="text-[12px] leading-relaxed text-[#6B6F76]">
                              Tip: green screen needs even lighting and a real green backdrop for clean edges. No backdrop? Use Blur or a Background above instead.
                            </p>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </section>
                )}

                {support.grade && <AutoFrameRow />}

                {support.grade && <CameraLookSection look={look} onChange={setLook} />}

                {(support.ai !== 'none' || support.chroma || support.grade) && <RecordOriginalToggle locked={recordingLocked} />}
              </div>
            </div>
          </div>
    </Modal>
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
        <span className="text-[13px] font-medium">{label}</span>
        <span className="text-[12px] text-[#6B6F76]">{hint}</span>
      </div>
      <input
        type="range"
        min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full accent-black"
        style={{ background: `linear-gradient(to right, #C7F000 ${pct}%, rgba(255,255,255,0.12) ${pct}%)` }}
      />
    </div>
  );
}
