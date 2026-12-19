/**
 * Covers made in the thumbnail designer are stored under this prefix with a
 * random name, served by GET /api/thumbnails/file/:name, and pointed at by the
 * `thumbnail` field of a take, edit, export or clip. Kept apart from targets.ts
 * (which imports half the app) so the purges can use it without a cycle: a
 * cover goes with the row it belongs to.
 */
export const CUSTOM_PREFIX = 'thumbnails/custom/';

/** The cover's storage key when it is one made here (ours to delete), else null. */
export const ownCover = (key: string | null | undefined): string | null => (key && key.startsWith(CUSTOM_PREFIX) ? key : null);
