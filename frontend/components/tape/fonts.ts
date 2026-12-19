import localFont from 'next/font/local';

/**
 * Landing type: one superfamily. Funnel Display for headlines (its narrow,
 * slightly mechanical cut reads like labelled equipment), Funnel Sans for
 * everything else. Timecodes use its tabular figures rather than a mono face.
 * Exposed as CSS variables; Tailwind maps them to font-tape-display / font-tape.
 * The files are in app/fonts (Google Fonts' own variable fonts, licences in
 * app/fonts/LICENSES.md); each weight below is its own face, as before.
 */
export const tapeDisplay = localFont({
  src: [
    { path: '../../app/fonts/funnel-display-variable.woff2', weight: '500', style: 'normal' },
    { path: '../../app/fonts/funnel-display-variable.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-tape-display',
  display: 'swap',
});

export const tapeBody = localFont({
  src: [
    { path: '../../app/fonts/funnel-sans-variable.woff2', weight: '400', style: 'normal' },
    { path: '../../app/fonts/funnel-sans-variable.woff2', weight: '500', style: 'normal' },
    { path: '../../app/fonts/funnel-sans-variable.woff2', weight: '700', style: 'normal' },
    { path: '../../app/fonts/funnel-sans-variable.woff2', weight: '800', style: 'normal' },
  ],
  variable: '--font-tape-body',
  display: 'swap',
});

export const tapeFontVars = `${tapeDisplay.variable} ${tapeBody.variable}`;
