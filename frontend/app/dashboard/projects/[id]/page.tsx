import { redirect } from 'next/navigation';
import { oldShowTarget, type Query } from '@/lib/nav/oldRoutes';

/**
 * The old show page. Everything it did now lives in the Library: the show's
 * sessions, transcripts and translations, AI voice, uploads, voiceovers,
 * rename, move and delete. Old links land on the matching Library page
 * (a take and its tab, or the Add recordings sheet): lib/nav/oldRoutes.ts.
 */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }): Promise<never> {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  redirect(oldShowTarget(id, query));
}
