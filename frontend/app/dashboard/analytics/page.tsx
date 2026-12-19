import { redirect } from 'next/navigation';
import { ANALYTICS_TARGET } from '@/lib/nav/oldRoutes';

// Post results live in Publish (Results tab) and on each session (docs/APP_STRUCTURE_RESEARCH.md: no Analytics page).
export default function Page(): never {
  redirect(ANALYTICS_TARGET);
}
