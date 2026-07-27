'use client';

import React, { useState, useRef, useEffect } from 'react';
import { X, Play, Pause, RotateCcw, Settings2 } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { CUE_EASE } from '@/components/cue/overlay';

interface TeleprompterProps {
  isOpen: boolean;
  onClose: () => void;
  scriptContent: string;
}

export default function Teleprompter({ isOpen, onClose, scriptContent }: TeleprompterProps) {
  const reduced = useReducedMotion();
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(2); // pixels per frame (60fps)
  const [fontSize, setFontSize] = useState(40); // px - larger default for overlay
  const [showSettings, setShowSettings] = useState(false);

  const contentRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const animationFrameRef = useRef<number | null>(null);
  const settingsPanelRef = useRef<HTMLDivElement>(null);

  // Close settings when clicking outside
  useEffect(() => {
    if (!showSettings) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (settingsPanelRef.current && !settingsPanelRef.current.contains(event.target as Node)) {
        // Check if click is not on the settings button itself
        const target = event.target as HTMLElement;
        if (!target.closest('[data-settings-button]')) {
          setShowSettings(false);
        }
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showSettings]);

  // Auto-scroll effect
  useEffect(() => {
    if (!isPlaying || !containerRef.current) return;

    const scroll = () => {
      if (containerRef.current) {
        const maxScroll = containerRef.current.scrollHeight - containerRef.current.clientHeight;

        if (containerRef.current.scrollTop >= maxScroll) {
          // Reached the end, stop scrolling
          setIsPlaying(false);
          return;
        }

        // Scroll by speed pixels per frame (at 60fps)
        containerRef.current.scrollTop += speed;
      }
      animationFrameRef.current = requestAnimationFrame(scroll);
    };

    animationFrameRef.current = requestAnimationFrame(scroll);

    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, [isPlaying, speed]);

  // Reset scroll to top
  const handleReset = () => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
    setIsPlaying(false);
  };

  // Increase speed
  const increaseSpeed = () => {
    setSpeed((prev) => Math.min(prev + 0.5, 10)); // Max 10
  };

  // Decrease speed
  const decreaseSpeed = () => {
    setSpeed((prev) => Math.max(prev - 0.5, 0.5)); // Min 0.5
  };

  // Increase font size
  const increaseFontSize = () => {
    setFontSize((prev) => Math.min(prev + 4, 64)); // Max 64px
  };

  // Decrease font size
  const decreaseFontSize = () => {
    setFontSize((prev) => Math.max(prev - 4, 16)); // Min 16px
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.99 }}
          animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.99 }}
          transition={reduced ? { duration: 0.15 } : { duration: 0.22, ease: CUE_EASE }}
          className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center"
        >
      {/* Dark Overlay Background */}
      <div className="absolute inset-0 bg-black/80 backdrop-blur-sm pointer-events-none" />

      {/* Teleprompter Container - Centered Overlay */}
      <div className="relative z-10 w-full h-full max-w-5xl max-h-[80vh] flex flex-col pointer-events-auto">
        {/* Close Button - Top Right */}
        <div className="absolute -top-2 -right-2 z-20">
          <button
            onClick={onClose}
            className="w-10 h-10 rounded-full bg-cue-surface/95 backdrop-blur-xl border border-white/[0.08] hover:bg-cue-bg flex items-center justify-center text-cue-text transition-all shadow-xl"
            title="Close teleprompter"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrolling Content Area */}
        <div
          ref={containerRef}
          className="flex-1 overflow-y-auto scrollbar-hide relative px-8 py-12"
          style={{
            scrollBehavior: 'auto',
          }}
        >
          {/* Padding top - reduced for text to start higher */}
          <div className="h-[10vh]"></div>

          {/* Script Content */}
          <div
            ref={contentRef}
            className="max-w-3xl mx-auto text-cue-text leading-relaxed text-center"
            style={{
              fontSize: `${fontSize}px`,
              lineHeight: '1.7',
              textShadow: '0 2px 4px rgba(0,0,0,0.8)',
            }}
            dangerouslySetInnerHTML={{
              __html: scriptContent || '<p class="text-cue-muted text-center">No script content available. Please add content in the script editor.</p>'
            }}
          />

          {/* Padding bottom */}
          <div className="h-[70vh]"></div>
        </div>

        {/* Bottom Control Bar - Compact with Rounded Top */}
        <div className="relative z-10 h-14 bg-cue-bg/90 backdrop-blur-xl border-t border-white/[0.08] rounded-t-3xl flex items-center justify-center gap-2 px-4">
          {/* Play/Pause Button */}
          <button
            onClick={() => setIsPlaying(!isPlaying)}
            className={`w-9 h-9 rounded-full flex items-center justify-center text-cue-text transition-all shadow-lg ${
              isPlaying
                ? 'bg-white/20 hover:bg-white/30'
                : 'bg-white/20 hover:bg-white/30'
            }`}
            title={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>

          {/* Reset Button */}
          <button
            onClick={handleReset}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-cue-text transition-all"
            title="Reset to top"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {/* Settings Button */}
          <button
            data-settings-button
            onClick={() => setShowSettings(!showSettings)}
            className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
              showSettings ? 'bg-cue-lime text-cue-bg hover:bg-cue-lime/90' : 'bg-white/10 hover:bg-white/20 text-cue-text'
            }`}
            title="Settings"
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>

          {/* Settings Panel */}
          {showSettings && (
            <div
              ref={settingsPanelRef}
              className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-cue-overlay/95 backdrop-blur-xl border border-white/[0.08] rounded-cue shadow-cue-panel p-4 min-w-[300px]"
            >
              <h3 className="text-cue-text font-semibold text-sm mb-3">Teleprompter Settings</h3>

              {/* Font Size Controls */}
              <div className="mb-4">
                <label className="text-cue-muted text-xs mb-2 block">Font Size</label>
                <div className="flex items-center gap-3">
                  <button
                    onClick={decreaseFontSize}
                    className="w-9 h-9 rounded bg-white/10 hover:bg-white/20 flex items-center justify-center text-cue-text transition-all"
                    title="Decrease font size"
                  >
                    <span className="text-sm font-bold">A-</span>
                  </button>
                  <span className="text-cue-text text-sm flex-1 text-center">{fontSize}px</span>
                  <button
                    onClick={increaseFontSize}
                    className="w-9 h-9 rounded bg-white/10 hover:bg-white/20 flex items-center justify-center text-cue-text transition-all"
                    title="Increase font size"
                  >
                    <span className="text-sm font-bold">A+</span>
                  </button>
                </div>
              </div>

              {/* Speed Controls */}
              <div>
                <label className="text-cue-muted text-xs mb-2 block">Scroll Speed</label>
                <div className="flex items-center gap-3">
                  <button
                    onClick={decreaseSpeed}
                    className="px-3 py-2 rounded bg-white/10 hover:bg-white/20 text-cue-text text-xs transition-all"
                    title="Decrease speed"
                  >
                    Slower
                  </button>
                  <span className="text-cue-text text-sm flex-1 text-center">{speed.toFixed(1)}x</span>
                  <button
                    onClick={increaseSpeed}
                    className="px-3 py-2 rounded bg-white/10 hover:bg-white/20 text-cue-text text-xs transition-all"
                    title="Increase speed"
                  >
                    Faster
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
