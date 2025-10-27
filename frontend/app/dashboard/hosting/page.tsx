'use client';

import React from 'react';
import { motion } from 'framer-motion';
import DashboardLayout from '@/components/dashboard/DashboardLayout';

export default function HostingPage() {
  return (
    <DashboardLayout>
      <div className="p-8 relative z-10 flex items-center justify-center min-h-[calc(100vh-4rem)]">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="text-center max-w-2xl"
        >
          {/* Platform Icons */}
          <div className="flex items-center justify-center gap-6 mb-8">
            {/* YouTube Icon */}
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.5, delay: 0.1 }}
              className="w-20 h-20 rounded-2xl bg-gradient-to-br from-red-600/20 to-red-500/20 border border-red-500/30 flex items-center justify-center"
            >
              <svg className="w-10 h-10 text-red-500" viewBox="0 0 24 24" fill="currentColor">
                <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
              </svg>
            </motion.div>

            {/* Spotify Icon */}
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.5, delay: 0.2 }}
              className="w-20 h-20 rounded-2xl bg-gradient-to-br from-green-600/20 to-emerald-500/20 border border-green-500/30 flex items-center justify-center"
            >
              <svg className="w-10 h-10 text-green-500" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/>
              </svg>
            </motion.div>

            {/* Apple Podcasts Icon */}
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.5, delay: 0.3 }}
              className="w-20 h-20 rounded-2xl bg-gradient-to-br from-purple-600/20 to-pink-500/20 border border-purple-500/30 flex items-center justify-center"
            >
              <svg className="w-10 h-10 text-purple-400" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm0 2.182c5.423 0 9.818 4.395 9.818 9.818 0 5.423-4.395 9.818-9.818 9.818-5.423 0-9.818-4.395-9.818-9.818 0-5.423 4.395-9.818 9.818-9.818zM12 5.09c-3.816 0-6.91 3.094-6.91 6.91 0 2.546 1.385 4.77 3.444 5.975.233.136.377.386.377.656v1.778c0 .414.336.75.75.75h4.678c.414 0 .75-.336.75-.75v-1.778c0-.27.144-.52.377-.656 2.059-1.205 3.444-3.429 3.444-5.975 0-3.816-3.094-6.91-6.91-6.91zm0 2.182c2.608 0 4.728 2.12 4.728 4.728 0 1.847-1.063 3.446-2.61 4.228-.439.223-.718.676-.718 1.168v.868H10.6v-.868c0-.492-.279-.945-.718-1.168-1.547-.782-2.61-2.381-2.61-4.228 0-2.608 2.12-4.728 4.728-4.728zm0 1.636c-1.705 0-3.091 1.386-3.091 3.092 0 .707.237 1.358.637 1.878.2.26.315.575.315.902v2.584h4.278V14.78c0-.327.115-.642.315-.902.4-.52.637-1.171.637-1.878 0-1.706-1.386-3.092-3.091-3.092z"/>
              </svg>
            </motion.div>
          </div>

          {/* Main Content */}
          <h2 className="text-4xl font-bold text-white mb-4">
            Share your stories with the world
          </h2>
          <p className="text-gray-400 mb-8 text-lg max-w-md mx-auto">
            Distribute directly to Spotify, YouTube and Apple Podcasts to reach audiences everywhere.
          </p>

          {/* Primary CTA */}
          <button className="btn-primary px-8 py-4 rounded-xl text-lg font-semibold mb-6 flex items-center gap-2 mx-auto">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            <span>Set up podcast</span>
          </button>

          {/* Waitlist Link */}
          <div className="flex items-center justify-center gap-2 text-sm text-gray-400">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
            </svg>
            <span>Already have a podcast?</span>
            <button className="text-opus-purple-400 hover:text-opus-purple-300 font-semibold transition-colors">
              Join waitlist
            </button>
          </div>

          {/* Features List */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.4 }}
            className="mt-12 grid grid-cols-3 gap-6"
          >
            {[
              { icon: '🎙️', text: 'Automatic distribution' },
              { icon: '📊', text: 'Analytics & insights' },
              { icon: '🔄', text: 'Sync across platforms' },
            ].map((feature, index) => (
              <div key={index} className="glass-card rounded-xl p-4 border border-white/10">
                <div className="text-3xl mb-2">{feature.icon}</div>
                <p className="text-sm text-gray-300">{feature.text}</p>
              </div>
            ))}
          </motion.div>
        </motion.div>
      </div>
    </DashboardLayout>
  );
}
