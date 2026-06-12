'use client';

import { motion } from 'framer-motion';
import { WaveMeter } from './WaveMeter';
import { RecDot } from './RecDot';
import { EASE_OUT, SPRING_TILE } from './motion';

/**
 * AliveStudioMock — a dark "Cue Studio" recording window that feels alive:
 * canvas waveform, REC sonar dot, participant tiles that spring in on a stagger,
 * and a looping "guest joined" toast. All transform/opacity. The product is the art.
 */
const TILES = ['Host', 'Guest', 'Guest', 'Screen'];

export function AliveStudioMock() {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#161514] shadow-[0_50px_120px_-50px_rgba(0,0,0,0.9),0_0_90px_-50px_rgba(199,240,0,0.25)]">
      {/* window bar */}
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-4 py-3">
        <span className="flex gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
        </span>
        <span className="ml-2 font-cockpit text-xs text-white/45">Cue Studio — Recording</span>
      </div>

      <div className="relative p-4">
        <motion.div
          className="grid grid-cols-2 gap-2.5"
          initial="show"
          animate="show"
          variants={{ show: { transition: { staggerChildren: 0.06, delayChildren: 0.1 } } }}
        >
          {TILES.map((label, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, scale: 0.92, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ ...SPRING_TILE, delay: 0.1 + i * 0.06 }}
              className="relative aspect-video overflow-hidden rounded-lg border border-white/[0.06] bg-[#1E1C1A]"
            >
              <div className="absolute left-1/2 top-[42%] h-9 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-[#C7F000] to-[#6B8000]" />
              <span className="absolute bottom-1.5 left-2 font-cockpit text-[10px] text-white/70">{label}</span>
              {i === 0 && (
                <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1.5 rounded-full bg-[#FF3B30]/15 px-1.5 py-0.5 font-cockpit text-[9px] font-bold text-[#FF6B60]">
                  <RecDot /> REC
                </span>
              )}
            </motion.div>
          ))}
        </motion.div>

        {/* control strip with canvas waveform */}
        <div className="mt-3 flex items-center gap-3 rounded-lg border border-white/[0.06] px-3 py-2">
          <div className="w-28"><WaveMeter bars={16} height={18} /></div>
          <span className="font-cockpit text-[10px] text-white/45">4K · 48kHz · 00:12:04</span>
          <span className="ml-auto rounded-md bg-[#FF3B30] px-2.5 py-1 font-cockpit text-[10px] font-bold text-white">Stop</span>
        </div>

        {/* looping toast */}
        <motion.div
          className="absolute bottom-16 right-6 flex items-center gap-2 rounded-lg border border-white/10 bg-[#1E1C1A] px-3 py-2 shadow-xl"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: [0, 1, 1, 0], y: [8, 0, 0, 8] }}
          transition={{ duration: 4.5, times: [0, 0.08, 0.9, 1], repeat: Infinity, repeatDelay: 4, ease: EASE_OUT }}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[#3FB950]" />
          <span className="font-cockpit text-[10px] text-white/70">Guest joined · uploading locally</span>
        </motion.div>
      </div>
    </div>
  );
}
