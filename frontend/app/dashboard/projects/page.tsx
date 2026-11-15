import { redirect } from 'next/navigation';

// The list of shows is the Library.
export default function Page(): never {
  redirect('/dashboard/library');
}
