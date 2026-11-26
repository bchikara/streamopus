import { redirect } from 'next/navigation';

// The podcasts list is a Library tab, not its own page.
export default function Page(): never {
  redirect('/dashboard/library?tab=podcasts');
}
