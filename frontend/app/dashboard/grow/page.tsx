import { redirect } from 'next/navigation';
import { GROW_TARGET } from '@/lib/nav/oldRoutes';

// The AI workers live where their work lands: the Publisher at the top of Publish > Posts.
export default function Page(): never {
  redirect(GROW_TARGET);
}
