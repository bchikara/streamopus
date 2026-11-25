import { RegistrationHost } from '@/components/tape/webinar/RegistrationHost';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RegistrationHost sessionId={id} />;
}
