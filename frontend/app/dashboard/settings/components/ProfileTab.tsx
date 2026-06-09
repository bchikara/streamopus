import React from 'react';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { ChevronRight, Lock } from 'lucide-react';
import { Avatar } from '@/components/cue';
import { useLanguage } from '@/contexts/LanguageContext';

interface User {
  name?: string;
  email?: string;
}

interface ProfileTabProps {
  user: User | null;
}

export default function ProfileTab({ user }: ProfileTabProps) {
  const { t } = useLanguage();

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="space-y-8"
    >
      <div>
        <div className="mb-6 flex items-center justify-between">
          <h2 className="font-display text-2xl font-medium tracking-tight text-cue-text">{t.settings.profile.title}</h2>
          <Link
            href="/dashboard/profile"
            className="flex items-center gap-1.5 text-sm font-medium text-cue-lime transition-colors hover:text-cue-lime/80"
          >
            {t.settings.profile.editProfile}
            <ChevronRight size={16} />
          </Link>
        </div>

        <div className="space-y-6">
          {/* Avatar */}
          <div className="flex items-center gap-6">
            <Avatar name={user?.name || 'User'} size="lg" className="!h-24 !w-24 text-3xl" />
          </div>

          {/* Name Field */}
          <div>
            <label className="mb-2 block text-sm font-medium text-cue-muted">{t.settings.profile.name}</label>
            <div className="text-lg font-medium text-cue-text">
              {user?.name || t.settings.profile.notSet}
            </div>
          </div>

          {/* Email Field */}
          <div>
            <label className="mb-2 block text-sm font-medium text-cue-muted">{t.settings.profile.email}</label>
            <div className="flex items-center gap-2 text-lg font-medium text-cue-text">
              {user?.email || t.settings.profile.notSet}
              <Lock size={16} className="text-cue-faint" />
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
