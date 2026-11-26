import { PodcastPage } from '@/components/tape/podcasts/PodcastPage';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PodcastPage id={id} />;
}
