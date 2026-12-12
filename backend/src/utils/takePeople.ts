import mongoose from 'mongoose';

/**
 * The people with a part in a take: its Recording's `takeParts` keys (a person's id, or `phone-<id>` for their
 * phone camera; the finished-show part 'program' is nobody). Used to scope a take with no session to its own people
 * (services/recordingPurge.ts, services/markerScope.ts), since its take id alone is not unique across accounts.
 */
export const partOwners = (parts: Record<string, unknown> | undefined | null): string[] =>
  [...new Set(Object.keys(parts ?? {}).map((k) => k.replace(/^phone-/, '')).filter((k) => mongoose.Types.ObjectId.isValid(k) && /^[0-9a-f]{24}$/i.test(k)))];
