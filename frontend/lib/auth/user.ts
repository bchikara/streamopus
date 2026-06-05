/**
 * Normalises the user object's identifier. `id` is what UserProfileContext returns
 * after the post-restructure REST /api/auth/me migration; the `_id` fallback exists
 * for any legacy path that still hands us a raw Mongo document. Remove the `_id`
 * branch once all paths are confirmed migrated.
 */
export function resolveUserId(
  user: { id?: string; _id?: string } | null | undefined,
): string | undefined {
  if (!user) return undefined;
  return user.id ?? user._id;
}

/**
 * Display name for a user across the studio. Falls back through name → username
 * → 'Guest' so the UI never renders an empty label.
 */
export function resolveUserName(
  user: { name?: string; username?: string } | null | undefined,
  fallback: string = 'Guest',
): string {
  if (!user) return fallback;
  return user.name || user.username || fallback;
}
