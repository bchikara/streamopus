import path from 'path';

/**
 * Whether `target` resolves to `root` or something under it. A bare
 * `startsWith(root)` also lets a sibling through (`uploads-old/` for `uploads`).
 */
export function isPathInside(root: string, target: string): boolean {
  const base = path.resolve(root);
  const resolved = path.resolve(target);
  return resolved === base || resolved.startsWith(base + path.sep);
}
