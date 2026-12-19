'use client';

import { length, type ImportTags } from './data';
import { CHIP } from '../ui';

/**
 * What an added file says about itself, read on import (backend
 * services/media/importTags.ts): when it was made, video or audio, its
 * length and picture size, and whether it came from a phone or a link.
 * Plain chips, like Frame.io's and Google Photos' file details.
 */

const ORIGIN: Record<ImportTags['origin'], string | null> = { upload: null, phone: 'From your phone', link: 'From a link', drive: 'From Google Drive', dropbox: 'From Dropbox', avatar: 'AI-generated (avatar)' };

function madeOn(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function tagLabels(tags: ImportTags): string[] {
  const out: string[] = [];
  if (tags.fileDate) out.push(`Made ${madeOn(tags.fileDate)}`);
  out.push(tags.type === 'video' ? 'Video' : 'Audio');
  if (tags.duration > 0) out.push(length(tags.duration));
  if (tags.quality && tags.resolution) out.push(`${tags.quality} (${tags.resolution.replace('x', ' x ')})`);
  if (tags.orientation === 'portrait') out.push('Portrait');
  const origin = ORIGIN[tags.origin];
  if (origin) out.push(origin);
  return out;
}

export function TakeTags({ tags }: { tags?: ImportTags }) {
  if (!tags) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-1.5" aria-label="File details" data-testid="take-tags">
      {tagLabels(tags).map((t) => <li key={t} className={CHIP}>{t}</li>)}
    </ul>
  );
}
