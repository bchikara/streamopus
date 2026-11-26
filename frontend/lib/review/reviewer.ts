/**
 * A reviewer without an account (the review page): a random key this browser
 * keeps so they can remove their own comments, and the name they typed. Both
 * stay only in this browser's storage; the server keeps a hash of the key on
 * their comments and nothing else (docs/legal/DATA_RETENTION.md).
 */

const KEY = 'cue-reviewer-key';
const NAME = 'cue-reviewer-name';

function randomKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

let memoryKey: string | null = null;

/** This browser's reviewer key, made on first use. With storage blocked it lasts only while the page is open. */
export function reviewerKey(): string {
  try {
    const have = localStorage.getItem(KEY);
    if (have && /^[A-Za-z0-9_-]{32,128}$/.test(have)) return have;
    const made = randomKey();
    localStorage.setItem(KEY, made);
    return made;
  } catch {
    memoryKey = memoryKey ?? randomKey();
    return memoryKey;
  }
}

export function savedName(): string {
  try { return localStorage.getItem(NAME) ?? ''; } catch { return ''; }
}

export function saveName(name: string): void {
  try { localStorage.setItem(NAME, name.trim().slice(0, 60)); } catch { /* storage blocked: asked again next visit */ }
}
