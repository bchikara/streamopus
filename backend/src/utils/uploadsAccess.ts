/**
 * Which files under the local `uploads/` folder a browser may load, and by
 * whom (security review 2026-11-25, L13). The folder used to be served whole
 * without sign-in; it also holds incoming files, extracted sound and
 * thumbnails that only the server reads.
 *
 * - `backgrounds/<file>`: camera backgrounds. Public: the studio draws them
 *   with plain <img> and canvas loads, and stage scenes and the stream renderer
 *   (no account) use them too. Random names.
 * - `audio/u<userId>_<file>`: AI voice made by that person; only them.
 * - `audio/preview_<file>`: voice samples; anyone signed in.
 * - everything else: never served.
 */

export type UploadRule = { kind: 'public' } | { kind: 'signed-in' } | { kind: 'owner'; userId: string };

const NAME = /^[A-Za-z0-9_-][\w.-]{0,199}$/;
const OWNED = /^u([0-9a-f]{24})_/;

/** The rule for one path under uploads/ (no leading slash), or null when it is never served. */
export function uploadRule(rel: string): UploadRule | null {
  const parts = rel.split('/');
  if (parts.length !== 2 || !NAME.test(parts[1]) || parts[1].includes('..')) return null;
  const [dir, name] = parts;
  if (dir === 'backgrounds') return { kind: 'public' };
  if (dir !== 'audio') return null;
  if (name.startsWith('preview_')) return { kind: 'signed-in' };
  const owned = OWNED.exec(name);
  return owned ? { kind: 'owner', userId: owned[1] } : null;
}

/** May this caller (user id, or undefined when signed out) read the file? */
export function mayReadUpload(rule: UploadRule | null, userId: string | undefined): boolean {
  if (!rule) return false;
  if (rule.kind === 'public') return true;
  if (!userId) return false;
  return rule.kind === 'signed-in' || rule.userId === String(userId);
}

/** File name for generated speech: whose it is decides who may play it back (uploadRule). */
export function speechFileName(voiceId: string, id: string, ext: string, owner: string | 'preview' | null): string {
  const safeVoice = voiceId.replace(/[^\w-]/g, '').slice(0, 60) || 'voice';
  const safeExt = /^\.\w{1,5}$/.test(ext) ? ext : '.wav';
  const prefix = owner === 'preview' ? 'preview_' : owner && /^[0-9a-f]{24}$/.test(owner) ? `u${owner}_` : '';
  return `${prefix}${safeVoice}_${id}${safeExt}`;
}
