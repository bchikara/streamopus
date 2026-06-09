import React from 'react';
import { motion } from 'framer-motion';
import { Zap } from 'lucide-react';
import { Button, Card } from '@/components/cue';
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
        <Button>{t.settings.subscription.upgradeToPro}</Button>
      </Card>
    </motion.div>
  );
}
