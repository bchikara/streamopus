import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ConnectGuideArticle } from '@/components/tape/help/ConnectHelpPages';
import { CONNECT_GUIDES, guideById } from '@/lib/help/connectGuides';

type Params = { params: Promise<{ guide: string }> };

/** Only the guides that exist; any other id is a real 404, not a streamed not-found page with status 200. */
export const dynamicParams = false;

export function generateStaticParams(): Array<{ guide: string }> {
  return CONNECT_GUIDES.map((g) => ({ guide: g.id }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const g = guideById((await params).guide);
  return g ? { title: `${g.title}: Cue`, description: g.summary } : { title: 'Guide not found: Cue' };
}

export default async function Page({ params }: Params) {
  const g = guideById((await params).guide);
  if (!g) notFound();
  return <ConnectGuideArticle guide={g} />;
}
