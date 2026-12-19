import { redirect } from 'next/navigation';

// Account and profile live in Settings.
export default function Page(): never {
  redirect('/dashboard/settings');
}
