import React from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Zap } from 'lucide-react';
import { Card } from '@/components/cue';
import { useLanguage } from '@/contexts/LanguageContext';

export default function SubscriptionTab() {
  const { t } = useLanguage();

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <h2 className="mb-6 font-display text-2xl font-medium tracking-tight text-cue-text">{t.settings.subscription.title}</h2>
      <Card className="p-8 text-center">
        <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full border border-cue-lime/25 bg-cue-lime/[0.06]">
          <Zap size={28} className="text-cue-lime" strokeWidth={1.75} />
        </div>
        <h3 className="mb-2 font-display text-xl font-medium tracking-tight text-cue-text">{t.settings.subscription.freePlan}</h3>
        <p className="mb-6 text-cue-muted">{t.settings.subscription.upgradeMessage}</p>
        {/* Billing isn't live yet — route interest to a real channel instead of a dead buy button */}
        <div className="flex flex-col items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 font-cockpit text-[11px] uppercase tracking-[0.16em] text-cue-muted">
            Paid plans coming soon
          </span>
          <Link href="/pricing" className="text-sm font-semibold text-cue-lime transition-colors hover:brightness-110">
            See what Pro will include
          </Link>
        </div>
      </Card>
    </motion.div>
  );
}
