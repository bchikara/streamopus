import { redirect } from 'next/navigation';

// "The Tape" was promoted to the official homepage at `/`.
export default function TapePreviewRedirect() {
  redirect('/');
}
