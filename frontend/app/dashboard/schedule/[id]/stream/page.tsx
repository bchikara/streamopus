import { StreamListings } from '@/components/tape/schedule/StreamListings';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StreamListings sessionId={id} />;
}
