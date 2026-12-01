import { PodcastPage } from '@/components/tape/podcasts/PodcastPage';
import { podcastTabOf } from '@/lib/podcast/tabs';

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string | string[] }> }) {
  const { id } = await params;
  const { tab } = await searchParams;
  return <PodcastPage id={id} initialTab={podcastTabOf(Array.isArray(tab) ? tab[0] : tab)} />;
}
