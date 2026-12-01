import { redirect } from 'next/navigation';

// The AI workers live where their work lands: the Publisher at the top of Library > Posts.
export default function Page(): never {
  redirect('/dashboard/library?tab=posts#publisher');
}
