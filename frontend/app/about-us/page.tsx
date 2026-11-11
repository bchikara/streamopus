import { redirect } from 'next/navigation';

// The About page lives at /about; this older route forwards there.
export default function AboutUsRedirect() {
  redirect('/about');
}
