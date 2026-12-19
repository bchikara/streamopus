'use client';

import { useEffect } from 'react';
import * as Sentry from '@sentry/nextjs';

/**
 * Last resort when a page crashes outside any other error screen: say so in
 * plain words, report it (when monitoring is on) and offer Try again (a fresh
 * load: the root crashed, so nothing smaller can recover it). A take
 * in progress is kept in the browser (lib/recording/takeJournal) and uploads
 * after the reload.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => { Sentry.captureException(error); }, [error]);
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#fff', color: '#000', fontFamily: 'system-ui, -apple-system, sans-serif', padding: 24 }}>
        <div style={{ maxWidth: 440, border: '2px solid #000', borderRadius: 24, padding: 32, boxShadow: '0 6px 0 0 #000', textAlign: 'center' }}>
          <h1 style={{ fontSize: 26, margin: '0 0 8px' }}>Something went wrong</h1>
          <p style={{ color: '#4A4E55', fontSize: 16, margin: '0 0 24px' }}>This page stopped working. Anything you were recording is kept on this computer and finishes uploading when the page opens again.</p>
          <button type="button" onClick={() => window.location.reload()} style={{ background: '#C7F000', border: '2px solid #000', borderRadius: 999, padding: '12px 24px', fontSize: 16, fontWeight: 600, boxShadow: '0 4px 0 0 #000', cursor: 'pointer' }}>Try again</button>
        </div>
      </body>
    </html>
  );
}
