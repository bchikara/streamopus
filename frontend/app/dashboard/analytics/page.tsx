import { redirect } from 'next/navigation';

// Analytics was dropped as a page (docs/APP_STRUCTURE_RESEARCH.md); numbers become a recap on each session.
export default function Page(): never {
  redirect('/dashboard');
}
