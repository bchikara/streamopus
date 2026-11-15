import { redirect } from 'next/navigation';

// Clips are reviewed inside each session in the Library and from Needs you on home.
export default function Page(): never {
  redirect('/dashboard/library');
}
