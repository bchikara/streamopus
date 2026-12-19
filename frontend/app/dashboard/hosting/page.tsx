import { redirect } from 'next/navigation';

// Go live starts from the setup chooser on home (Go live), not a page.
export default function Page(): never {
  redirect('/dashboard');
}
