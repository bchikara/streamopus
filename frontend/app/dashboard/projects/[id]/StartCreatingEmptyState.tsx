'use client';

import { motion } from 'framer-motion';
import { Calendar, Video, Upload, Pencil, Mic } from 'lucide-react';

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
      icon: <Calendar className="h-8 w-8" strokeWidth={1.75} />,
      title: 'Plan',
      description: 'Schedule and invite guests.',
      onClick: onPlan,
    },
    {
      icon: <Video className="h-8 w-8" strokeWidth={1.75} />,
      title: 'Record',
      description: 'Record or live stream.',
      onClick: onRecord,
    },
    {
      icon: <Upload className="h-8 w-8" strokeWidth={1.75} />,
      title: 'Upload',
      description: 'Edit and transcribe files.',
      onClick: onUpload,
    },
    {
      icon: <Pencil className="h-8 w-8" strokeWidth={1.75} />,
      title: 'Edit',
      description: 'Create clips and episodes.',
      onClick: onEdit,
    },
    {
      icon: <Mic className="h-8 w-8" strokeWidth={1.75} />,
      title: 'AI Voice',
      description: 'Convert text to speech.',
      onClick: () => {},
    },
  ];

  return (
    <div className="py-12">
      {/* Header with thumbnail placeholders */}
      <div className="mb-12 text-center">
        <div className="mb-6 flex items-center justify-center gap-4">
          <div className="h-24 w-24 rounded-cue-lg border border-white/[0.08] bg-cue-raised" />
          <div className="h-24 w-24 rounded-cue-lg border border-cue-lime/20 bg-cue-lime/[0.06]" />
        </div>
        <h2 className="mb-3 font-display text-3xl font-medium tracking-tight text-cue-text">Start creating</h2>
        <p className="text-lg text-cue-muted">
          Record something, dive into editing or upload files to use here.
        </p>
      </div>

      {/* Action Cards Grid */}
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 md:grid-cols-3 lg:grid-cols-5">
        {actions.map((action, index) => (
          <motion.button
            key={action.title}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: index * 0.1 }}
            onClick={action.onClick}
            className="group relative rounded-cue-lg border border-white/[0.08] bg-cue-surface p-6 text-left transition-colors hover:border-cue-lime/30 hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
          >
            <div className="mb-4 text-cue-muted transition-colors group-hover:text-cue-lime">
              {action.icon}
            </div>
            <h3 className="mb-2 text-lg font-medium text-cue-text">{action.title}</h3>
            <p className="text-sm text-cue-muted">{action.description}</p>
          </motion.button>
        ))}
      </div>
    </div>
  );
}
