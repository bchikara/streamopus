'use client';

import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { tapeFontVars } from './fonts';

const noop = () => () => undefined;

/**
 * Renders an overlay into document.body. The app bar (and any bar with
 * `backdrop-blur`, `transform` or `filter`) becomes the containing block for
 * position:fixed children, so a "full height" panel mounted inside it would
 * be clipped to the bar's 64 px. Nothing renders on the server or during
 * hydration (useSyncExternalStore's server snapshot is false), so the server
 * HTML and the first client render match. The wrapper carries the tape fonts,
 * which live on page wrappers rather than on body.
 */
export function Portal({ children }: { children: React.ReactNode }) {
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  if (!mounted) return null;
  return createPortal(<div className={`${tapeFontVars} font-tape text-black antialiased`}>{children}</div>, document.body);
}
