import { redirect } from 'next/navigation';

// Profile and Settings are one Account page.
export default function Page(): never {
  redirect('/dashboard/account');
}
