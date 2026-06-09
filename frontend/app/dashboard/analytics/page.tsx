'use client';

import { BarChart3 } from 'lucide-react';
import { DashboardShell } from '@/components/cue';
import { ComingSoon } from '@/components/cue/dashboard/ComingSoon';

export default function AnalyticsPage() {
  return (
    <DashboardShell title="Analytics">
      <ComingSoon
        icon={BarChart3}
        title="Analytics is coming"
        body="Track views, watch-time, audience growth, and which clips are landing — across every platform you publish to, in one place."
      />
    </DashboardShell>
  );
}
