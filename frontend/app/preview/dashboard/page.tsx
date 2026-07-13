import { Overview } from '@/components/cue/dashboard/Overview';

// Public design showcase of the dashboard Overview (no auth), rendered with
// labeled sample data. The real /dashboard renders <Overview /> which shows
// only the signed-in user's actual data.
export default function DashboardPreview() {
  return <Overview demo />;
}
