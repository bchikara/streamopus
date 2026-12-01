import { redirect } from 'next/navigation';

// Post results live in the Library (Results tab) and on each session (docs/APP_STRUCTURE_RESEARCH.md: no Analytics page).
export default function Page(): never {
  redirect('/dashboard/library?tab=results');
}
