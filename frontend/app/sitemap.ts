import type { MetadataRoute } from 'next';
import { PUBLIC_PAGES, siteUrl } from '@/lib/seo/site';

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return PUBLIC_PAGES.map((p) => ({ url: new URL(p.path, base).toString(), changeFrequency: p.changeFrequency, priority: p.priority }));
}
