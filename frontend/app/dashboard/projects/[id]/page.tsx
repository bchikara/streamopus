import { redirect } from 'next/navigation';

/**
 * The old show page. Everything it did now lives in the Library: the show's
 * sessions, transcripts, uploads, voiceovers, rename, move and delete.
 */
export default async function Page({ params }: { params: Promise<{ id: string }> }): Promise<never> {
  const { id } = await params;
  redirect(/^[a-f0-9]{24}$/i.test(id) ? `/dashboard/library?show=${id}` : '/dashboard/library');
}
