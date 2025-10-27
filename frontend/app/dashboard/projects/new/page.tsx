'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import DashboardLayout from '@/components/dashboard/DashboardLayout';
import { useProject } from '@/contexts/ProjectContext';

export default function NewProjectPage() {
  const router = useRouter();
  const { setSessionModalOpen, setUploadModalOpen } = useProject();

  const actions = [
    {
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      ),
      title: 'Plan',
      description: 'Schedule and invite guests.',
      onClick: () => setSessionModalOpen(true),
    },
    {
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
        </svg>
      ),
      title: 'Record',
      description: 'Record or live stream.',
      onClick: () => router.push('/studio/record'),
    },
    {
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
        </svg>
      ),
      title: 'Upload',
      description: 'Edit and transcribe files.',
      onClick: () => setUploadModalOpen(true),
    },
    {
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
        </svg>
      ),
      title: 'Edit',
      description: 'Create clips and episodes.',
      onClick: () => router.push('/editor'),
    },
    {
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
        </svg>
      ),
      title: 'AI Voice',
      description: 'Convert text to speech.',
      onClick: () => {},
      isPro: true,
    },
  ];

  return (
    <DashboardLayout>
      <div className="min-h-[calc(100vh-4rem)] flex flex-col">
        {/* Breadcrumb */}
        <div className="p-8 pb-0">
          <div className="flex items-center gap-2 text-sm text-gray-400 mb-8">
            <button
              onClick={() => router.push('/dashboard/projects')}
              className="hover:text-white transition-colors"
            >
              Projects
            </button>
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
            <span className="text-white">Untitled</span>
            <button className="ml-2 p-1 text-gray-400 hover:text-white hover:bg-white/10 rounded transition-all">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" />
              </svg>
            </button>
          </div>
        </div>

        {/* Start Creating Section - Centered */}
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="max-w-4xl w-full">
            {/* Hero Images */}
            <div className="flex items-center justify-center gap-4 mb-8">
              <div className="w-20 h-20 rounded-full bg-gradient-to-br from-opus-purple-600/30 to-opus-gold-500/30 flex items-center justify-center overflow-hidden">
                <div className="w-full h-full bg-gradient-to-br from-blue-500/40 to-purple-500/40" />
              </div>
              <div className="w-20 h-20 rounded-full bg-gradient-to-br from-opus-purple-600/30 to-opus-gold-500/30 flex items-center justify-center overflow-hidden">
                <div className="w-full h-full bg-gradient-to-br from-purple-500/40 to-pink-500/40" />
              </div>
            </div>

            <h1 className="text-4xl font-bold text-white text-center mb-3">
              Start creating
            </h1>
            <p className="text-gray-400 text-center mb-12">
              Record something, dive into editing or upload files to use here.
            </p>

            {/* Action Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
              {actions.map((action, index) => (
                <motion.button
                  key={action.title}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: index * 0.1 }}
                  onClick={action.onClick}
                  className="relative group glass-card rounded-2xl p-6 border border-white/10 hover:border-opus-purple-500/50 transition-all text-left"
                >
                  {/* Icon */}
                  <div className="w-12 h-12 rounded-xl bg-white/5 flex items-center justify-center mb-4 group-hover:bg-white/10 transition-all">
                    {action.icon}
                  </div>

                  {/* Title */}
                  <h3 className="text-white font-semibold text-base mb-1">
                    {action.title}
                  </h3>

                  {/* Description */}
                  <p className="text-sm text-gray-400">
                    {action.description}
                  </p>

                  {/* PRO Badge */}
                  {action.isPro && (
                    <div className="absolute top-4 right-4 px-2 py-0.5 bg-opus-purple-600 text-white text-xs font-bold rounded">
                      PRO
                    </div>
                  )}

                  {/* Hover Effect */}
                  <div className="absolute inset-0 bg-gradient-to-br from-opus-purple-600/0 to-opus-gold-500/0 group-hover:from-opus-purple-600/5 group-hover:to-opus-gold-500/5 transition-all duration-300 rounded-2xl pointer-events-none" />
                </motion.button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
