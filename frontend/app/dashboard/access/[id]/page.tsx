import { AccessRequestPage } from '@/components/tape/access/AccessRequestPage';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AccessRequestPage id={id} />;
}
