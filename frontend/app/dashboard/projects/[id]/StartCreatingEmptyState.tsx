'use client';

import { motion } from 'framer-motion';

export function StartCreatingEmptyState({
  onPlan,
  onRecord,
  onUpload,
  onEdit,
}: {
  onPlan: () => void;
  onRecord: () => void;
  onUpload: () => void;
  onEdit: () => void;
}) {
  const actions = [
    {
      icon: (
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      ),
      title: 'Plan',
      description: 'Schedule and invite guests.',
      onClick: onPlan,
    },
    {
      icon: (
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
        </svg>
      ),
      title: 'Record',
      description: 'Record or live stream.',
      onClick: onRecord,
    },
    {
      icon: (
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
        </svg>
      ),
      title: 'Upload',
      description: 'Edit and transcribe files.',
      onClick: onUpload,
    },
    {
      icon: (
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
        </svg>
      ),
      title: 'Edit',
      description: 'Create clips and episodes.',
      onClick: onEdit,
    },
    {
      icon: (
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
        </svg>
      ),
      title: 'AI Voice',
      description: 'Convert text to speech.',
      onClick: () => {},
    },
  ];

  return (
    <div className="py-12">
      {/* Header with avatar image placeholders */}
      <div className="text-center mb-12">
        <div className="flex items-center justify-center gap-4 mb-6">
          <div className="w-24 h-24 rounded-2xl bg-gradient-to-br from-opus-purple-600/30 to-opus-gold-500/30 border border-white/10" />
          <div className="w-24 h-24 rounded-2xl bg-gradient-to-br from-blue-600/30 to-cyan-600/30 border border-white/10" />
        </div>
        <h2 className="text-3xl font-bold text-white mb-3">Start creating</h2>
        <p className="text-gray-400 text-lg">
          Record something, dive into editing or upload files to use here.
        </p>
      </div>

      {/* Action Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4 max-w-6xl mx-auto">
        {actions.map((action, index) => (
          <motion.button
            key={action.title}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: index * 0.1 }}
            onClick={action.onClick}
            className="group relative p-6 rounded-2xl bg-white/5 border border-white/10 hover:bg-white/10 hover:border-opus-purple-500/50 transition-all text-left"
          >
            <div className="mb-4 text-gray-400 group-hover:text-opus-purple-400 transition-colors">
              {action.icon}
            </div>
            <h3 className="text-white font-semibold text-lg mb-2">{action.title}</h3>
            <p className="text-gray-400 text-sm">{action.description}</p>
          </motion.button>
        ))}
      </div>
    </div>
  );
}
