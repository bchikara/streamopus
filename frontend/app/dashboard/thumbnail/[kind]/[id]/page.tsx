'use client';

import { use } from 'react';
import { ThumbnailDesigner } from '@/components/tape/thumbnails/ThumbnailDesigner';
import { isThumbKind } from '@/lib/thumbnails/design';

export default function Page({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = use(params);
  if (!isThumbKind(kind)) return <p className="p-8 text-[17px]">There is no thumbnail designer for that.</p>;
  return <ThumbnailDesigner kind={kind} id={id} />;
}
