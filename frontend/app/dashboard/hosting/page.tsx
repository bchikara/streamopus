'use client';

import React from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Youtube, Music2, Podcast, Zap, UserPlus } from 'lucide-react';
import { DashboardShell } from '@/components/cue';

const PLATFORMS = [
  { icon: Youtube, label: 'YouTube' },
  { icon: Music2, label: 'Spotify' },
  { icon: Podcast, label: 'Apple Podcasts' },
];

export default function HostingPage() {
  return (
    <DashboardShell title="Hosting">
      <div className="flex min-h-[calc(100vh-16rem)] items-center justify-center">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="max-w-2xl text-center"
        >
          {/* Platform Icons */}
          <div className="mb-8 flex items-center justify-center gap-4">
            {PLATFORMS.map((platform, index) => {
              const Icon = platform.icon;
              return (
                <motion.div
                  key={platform.label}
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.5, delay: 0.1 * (index + 1) }}
                  className="grid h-20 w-20 place-items-center rounded-cue-lg border border-cue-lime/25 bg-cue-lime/[0.06] text-cue-lime"
                >
                  <Icon size={36} strokeWidth={1.5} />
                </motion.div>
              );
            })}
          </div>

          {/* Main Content */}
          <h2 className="mb-4 font-display text-4xl font-medium tracking-tight text-cue-text">
            Share your stories with the world
          </h2>
          <p className="mx-auto mb-8 max-w-md text-lg text-cue-muted">
            Distribute directly to Spotify, YouTube and Apple Podcasts to reach audiences everywhere.
          </p>

          {/* Honest status: hosting isn't built yet — don't fake a setup flow */}
          <div className="mb-6 flex justify-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 font-cockpit text-[11px] uppercase tracking-[0.16em] text-cue-muted">
              <Zap size={13} className="text-cue-lime" /> Coming soon
            </span>
          </div>

          {/* Real interest capture */}
          <div className="flex items-center justify-center gap-2 text-sm text-cue-muted">
            <UserPlus size={16} />
            <span>Want hosting early?</span>
            <Link href="/contact" className="font-semibold text-cue-lime transition-colors hover:text-cue-lime-dim">
              Tell us
            </Link>
          </div>
        </motion.div>
      </div>
    </DashboardShell>
  );
}
