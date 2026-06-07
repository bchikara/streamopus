import { redirect } from 'next/navigation';

// The dark design was promoted to the official homepage at `/`.
// This preview path now redirects there.
export default function DarkPreviewRedirect() {
  redirect('/');
}
