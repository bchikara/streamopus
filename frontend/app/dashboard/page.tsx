'use client';

import React from 'react';
import { motion } from 'framer-motion';
import DashboardLayout from '@/components/dashboard/DashboardLayout';

export default function DashboardPage() {
  const handleCreateStudio = () => {
    // Generate unique studio ID
    const studioId = `studio-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    // Redirect to setup page as host
    window.location.href = `/studio/${studioId}?role=host`;
  };

  const quickActions = [
    {
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" />
        </svg>
      ),
      label: 'Record',
      onClick: handleCreateStudio,
      color: 'from-red-600 to-rose-600',
    },
    {
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
        </svg>
      ),
      label: 'Edit',
      href: '/editor',
      color: 'from-blue-600 to-cyan-600',
    },
    {
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15.536a5 5 0 001.414 1.06m2.828-9.9a9 9 0 00-5.656 5.656" />
        </svg>
      ),
      label: 'Go live',
      href: '/studio/live',
      color: 'from-purple-600 to-pink-600',
    },
    {
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      ),
      label: 'Plan',
      href: '/dashboard/schedule',
      color: 'from-emerald-600 to-teal-600',
    },
    {
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
        </svg>
      ),
      label: 'Upload',
      href: '/dashboard/upload',
      color: 'from-amber-600 to-orange-600',
    },
  ];

  const aiTools = [
    {
      title: 'AI Translate',
      description: 'Translate, dub, and lip-sync your video into 30 languages to reach a global audience.',
      isPro: true,
      image: '/ai-translate.jpg',
      gradient: 'from-purple-600/20 to-blue-600/20',
    },
    {
      title: 'Magic Audio',
      description: 'Transform audio into studio-quality sound.',
      isPro: false,
      image: '/magic-audio.jpg',
      gradient: 'from-emerald-600/20 to-teal-600/20',
    },
    {
      title: 'Magic Clips',
      description: 'Generate social shorts from longer videos.',
      isPro: true,
      image: '/magic-clips.jpg',
      gradient: 'from-pink-600/20 to-rose-600/20',
    },
    {
      title: 'Show Notes',
      description: 'Summaries, chapters & quotes with a click.',
      isPro: true,
      image: '/show-notes.jpg',
      gradient: 'from-amber-600/20 to-orange-600/20',
    },
    {
      title: 'Captions',
      description: 'Add captions with engaging animations.',
      isPro: false,
      image: '/captions.jpg',
      gradient: 'from-blue-600/20 to-cyan-600/20',
    },
    {
      title: 'Transcribe',
      description: 'Import files to instantly transcribe.',
      isPro: false,
      image: '/transcribe.jpg',
      gradient: 'from-violet-600/20 to-purple-600/20',
    },
    {
      title: 'AI Voice',
      description: 'Generate audio that mirrors your voice.',
      isPro: true,
      image: '/ai-voice.jpg',
      gradient: 'from-red-600/20 to-pink-600/20',
    },
    {
      title: 'Animated Clips',
      description: 'Remix shorts into fun animations.',
      isPro: false,
      image: '/animated-clips.jpg',
      gradient: 'from-indigo-600/20 to-blue-600/20',
    },
  ];

  return (
    <DashboardLayout>
      <div className="p-8 relative z-10">
        {/* Quick Actions */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="mb-12"
        >
          <div className="flex items-center justify-center gap-8">
            {quickActions.map((action, index) => (
              action.onClick ? (
                <motion.button
                  key={action.label}
                  onClick={action.onClick}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: index * 0.1 }}
                  className="group flex flex-col items-center gap-3 cursor-pointer"
                >
                  <div className={`w-16 h-16 rounded-2xl bg-gradient-to-br ${action.color} flex items-center justify-center text-white shadow-2xl group-hover:scale-110 transition-transform duration-300`}>
                    {action.icon}
                  </div>
                  <span className="text-sm text-gray-300 font-medium group-hover:text-white transition-colors">
                    {action.label}
                  </span>
                </motion.button>
              ) : (
                <motion.a
                  key={action.label}
                  href={action.href}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: index * 0.1 }}
                  className="group flex flex-col items-center gap-3 cursor-pointer"
                >
                  <div className={`w-16 h-16 rounded-2xl bg-gradient-to-br ${action.color} flex items-center justify-center text-white shadow-2xl group-hover:scale-110 transition-transform duration-300`}>
                    {action.icon}
                  </div>
                  <span className="text-sm text-gray-300 font-medium group-hover:text-white transition-colors">
                    {action.label}
                  </span>
                </motion.a>
              )
            ))}
          </div>
        </motion.div>

        {/* AI Tools Section */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.3 }}
        >
          <h2 className="text-3xl font-bold text-white mb-8">AI tools</h2>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
            {aiTools.map((tool, index) => (
              <motion.div
                key={tool.title}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.4 + index * 0.05 }}
                className="group relative glass-card rounded-2xl overflow-hidden border border-white/10 hover:border-white/20 transition-all duration-300 cursor-pointer"
              >
                {/* Tool Image/Placeholder */}
                <div className={`h-48 bg-gradient-to-br ${tool.gradient} relative overflow-hidden`}>
                  <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent" />

                  {/* PRO Badge */}
                  {tool.isPro && (
                    <div className="absolute top-3 right-3 px-2.5 py-1 bg-opus-purple-600 text-white text-xs font-bold rounded-full">
                      PRO
                    </div>
                  )}

                  {/* Placeholder Icon */}
                  <div className="absolute inset-0 flex items-center justify-center">
                    <svg className="w-16 h-16 text-white/20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                  </div>
                </div>

                {/* Tool Info */}
                <div className="p-5">
                  <h3 className="text-lg font-bold text-white mb-2 group-hover:text-opus-purple-300 transition-colors">
                    {tool.title}
                  </h3>
                  <p className="text-sm text-gray-400 leading-relaxed">
                    {tool.description}
                  </p>
                </div>

                {/* Hover Effect */}
                <div className="absolute inset-0 bg-gradient-to-br from-opus-purple-600/0 to-opus-gold-500/0 group-hover:from-opus-purple-600/10 group-hover:to-opus-gold-500/10 transition-all duration-300 pointer-events-none" />
              </motion.div>
            ))}
          </div>
        </motion.div>
      </div>
    </DashboardLayout>
  );
}
