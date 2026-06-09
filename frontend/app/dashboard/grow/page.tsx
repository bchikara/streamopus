'use client';

import { Sprout } from 'lucide-react';
import { DashboardShell } from '@/components/cue';
import { ComingSoon } from '@/components/cue/dashboard/ComingSoon';

export default function GrowPage() {
  return (
    <DashboardShell title="Grow">
      <ComingSoon
        icon={Sprout}
        title="Grow your audience on autopilot"
        body="Automate comment replies and story/DM responses for your Reels and posts, schedule cross-platform publishing, and turn engagement into followers — without the manual grind."
      />
    </DashboardShell>
  );
}
