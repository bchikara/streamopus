import { redirect } from 'next/navigation';

// Shows are created when you record or book; the list is the Library.
export default function Page(): never {
  redirect('/dashboard/library');
}
