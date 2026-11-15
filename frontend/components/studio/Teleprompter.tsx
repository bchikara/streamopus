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
      <div className="absolute inset-0 rounded-[28px] bg-black/90 pointer-events-none" />

      {/* Teleprompter Container - Centered Overlay */}
      <div className="relative z-10 w-full h-full max-w-5xl max-h-[80vh] flex flex-col pointer-events-auto">
        {/* Close Button - Top Right */}
        <div className="absolute -top-2 -right-2 z-20">
          <button
            onClick={onClose}
            className="grid h-10 w-10 place-items-center rounded-full border-[1.5px] border-black bg-white text-black hover:bg-[#F6F7F8]"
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
            className="max-w-3xl mx-auto text-white leading-relaxed text-center"
            style={{
              fontSize: `${fontSize}px`,
              lineHeight: '1.7',
              textShadow: '0 2px 4px rgba(0,0,0,0.8)',
            }}
            dangerouslySetInnerHTML={{
              __html: scriptContent || '<p style="color:rgba(255,255,255,0.55);text-align:center">Your notes are empty. Write them in Notes (More &rsaquo; Notes), then open the teleprompter again.</p>'
            }}
          />

          {/* Padding bottom */}
          <div className="h-[70vh]"></div>
        </div>

        {/* Bottom Control Bar - Compact with Rounded Top */}
        <div className="relative z-10 mx-auto mb-4 flex w-max items-center justify-center gap-2 rounded-full border-2 border-black bg-white px-3 py-2 shadow-[0_4px_0_0_#000]">
          {/* Play/Pause Button */}
          <button
            onClick={() => setIsPlaying(!isPlaying)}
            className="grid h-10 w-10 place-items-center rounded-full bg-black text-white"
            title={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>

          {/* Reset Button */}
          <button
            onClick={handleReset}
            className="grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-black/15 text-black hover:border-black"
            title="Back to the top"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {/* Settings Button */}
          <button
            data-settings-button
            onClick={() => setShowSettings(!showSettings)}
            className={`grid h-9 w-9 place-items-center rounded-full border-[1.5px] text-black ${showSettings ? 'border-black bg-[#C7F000]' : 'border-black/15 hover:border-black'}`}
            title="Settings"
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>

          {/* Settings Panel */}
          {showSettings && (
            <div
              ref={settingsPanelRef}
              className="absolute bottom-full left-1/2 mb-3 min-w-[300px] -translate-x-1/2 rounded-[16px] border-2 border-black bg-white p-4 text-black shadow-[0_4px_0_0_#000]"
            >
              <h3 className="mb-3 text-[14px] font-semibold">Teleprompter</h3>

              {/* Font Size Controls */}
              <div className="mb-4">
                <label className="mb-2 block text-[12px] text-[#4A4E55]">Font Size</label>
                <div className="flex items-center gap-3">
                  <button
                    onClick={decreaseFontSize}
                    className="grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-black/15 text-black hover:border-black"
                    title="Decrease font size"
                  >
                    <span className="text-sm font-bold">A-</span>
                  </button>
                  <span className="flex-1 text-center text-[14px] tabular-nums">{fontSize}px</span>
                  <button
                    onClick={increaseFontSize}
                    className="grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-black/15 text-black hover:border-black"
                    title="Increase font size"
                  >
                    <span className="text-sm font-bold">A+</span>
                  </button>
                </div>
              </div>

              {/* Speed Controls */}
              <div>
                <label className="mb-2 block text-[12px] text-[#4A4E55]">Scroll Speed</label>
                <div className="flex items-center gap-3">
                  <button
                    onClick={decreaseSpeed}
                    className="rounded-full border-[1.5px] border-black/15 px-3 py-1.5 text-[12px] text-black hover:border-black"
                    title="Decrease speed"
                  >
                    Slower
                  </button>
                  <span className="flex-1 text-center text-[14px] tabular-nums">{speed.toFixed(1)}x</span>
                  <button
                    onClick={increaseSpeed}
                    className="rounded-full border-[1.5px] border-black/15 px-3 py-1.5 text-[12px] text-black hover:border-black"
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
