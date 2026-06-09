import { Overview } from '@/components/cue/dashboard/Overview';

// Public preview of the dashboard Overview (no auth). Same component as the
// real /dashboard so they never drift.
export default function DashboardPreview() {
  return <Overview />;
}
