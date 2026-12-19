import { getPresignedDownloadUrl } from '../r2Service';

/**
 * Instagram and Facebook fetch the video themselves from a public address.
 * Cue hands them a signed storage link that works for a few hours only:
 * long enough for Meta to download it while the container processes (an
 * Instagram container itself lasts 24 hours; a retry makes a new link), and
 * short enough that a leaked link soon stops working. The link is never
 * logged or stored on the post.
 */

export const META_FETCH_TTL_SEC = 3 * 3600;

export type MediaUrlFor = (key: string) => Promise<string>;

export const signedMediaUrl: MediaUrlFor = (key) => getPresignedDownloadUrl(key, META_FETCH_TTL_SEC);
